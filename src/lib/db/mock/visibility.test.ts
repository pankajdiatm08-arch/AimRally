import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./rpc";
import { MockStore, type Row } from "./store";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WHO CAN FIND A CLASS — MIGRATION 148's RULES
 * ═══════════════════════════════════════════════════════════════════════
 *  Built on a store created per test, so nothing here touches mock-data/ or
 *  depends on the demo dataset.
 *
 *  ⚠️  WHAT THESE CANNOT PROVE, STATED UP FRONT.
 *
 *      The `roster` boundary is Row Level Security, and the mock has none.
 *      "A stranger cannot read a roster-only class" is enforced by the
 *      policy in 148 and can only be demonstrated against real Postgres —
 *      where no migration in this project has ever run. That assertion
 *      belongs in the cucumber suite and is honestly recorded as unverified
 *      until a database exists.
 *
 *      What IS provable here is everything the application owns: who may
 *      change visibility, the refuse-to-narrow-once-seats-are-sold rule, the
 *      series cascade, the audit trail, and — most valuable of all — that
 *      the listing queries actually exclude what they claim to.
 */

const MENTOR = "00000000-0000-0000-0000-0000000000b1";
const OTHER_MENTOR = "00000000-0000-0000-0000-0000000000b2";
const ADMIN = "00000000-0000-0000-0000-0000000000a1";
const VERIFIER_ONLY = "00000000-0000-0000-0000-0000000000a3";
const LEARNER = "00000000-0000-0000-0000-0000000000c1";

const PUBLIC_SESSION = "00000000-0000-0000-0000-0000000000d1";
const HIDDEN_SESSION = "00000000-0000-0000-0000-0000000000d2";
const SERIES = "00000000-0000-0000-0000-0000000000f1";
const CAMPAIGN = "00000000-0000-0000-0000-0000000000e1";

const soon = new Date(Date.now() + 3 * 86400_000).toISOString();

let store: MockStore;

function seed(): void {
  store = new MockStore();

  store.rows("profiles").push(
    { id: MENTOR, full_name: "Anita Qualifier", email: "a@example.com" },
    { id: OTHER_MENTOR, full_name: "Sanjay Qualifier", email: "s@example.com" },
    { id: ADMIN, full_name: "Staff", email: "staff@example.com", is_internal: true },
    { id: VERIFIER_ONLY, full_name: "Verifier", email: "v@example.com", is_internal: true },
    { id: LEARNER, full_name: "Ravi Learner", email: "r@example.com" },
  );
  store.rows("admin_profiles").push(
    { user_id: ADMIN, scopes: ["platform", "verification", "finance", "safety"] },
    // Scoped to verifications only — the "an admin is not every admin" case.
    { user_id: VERIFIER_ONLY, scopes: ["verification"] },
  );
  store.rows("role_memberships").push(
    { user_id: MENTOR, role: "mentor", status: "active" },
    { user_id: OTHER_MENTOR, role: "mentor", status: "active" },
    { user_id: ADMIN, role: "admin", status: "active" },
    { user_id: VERIFIER_ONLY, role: "admin", status: "active" },
    { user_id: LEARNER, role: "learner", status: "active" },
  );
  store.rows("verticals").push({ key: "bpsc", label: "BPSC", enabled: true, category: "exam", sort_order: 1 });

  const session = (id: string, visibility: string): Row => ({
    id, mentor_id: MENTOR, campaign_id: null, title: `BPSC answer structure ${id.slice(-2)}`,
    vertical_key: "bpsc", description: "How to structure a 15-marker.", price_paise: 0,
    mode: "video", language: "en", scheduled_at: soon, duration_minutes: 60,
    timezone: "Asia/Kolkata", floor_learners: 2, capacity: 10, status: "scheduled",
    visibility, meeting_link: null, completed_at: null, created_at: soon, updated_at: soon,
  });
  store.rows("sessions").push(session(PUBLIC_SESSION, "public"), session(HIDDEN_SESSION, "roster"));

  store.rows("session_series").push({
    id: SERIES, mentor_id: MENTOR, title: "BPSC foundation", vertical_key: "bpsc",
    cadence: "weekly", occurrences: 4, price_paise: 0, visibility: "public", created_at: soon,
  });
  store.rows("campaigns").push({
    id: CAMPAIGN, originator_id: LEARNER, title: "We want answer-writing practice",
    vertical_key: "bpsc", description: null, per_learner_paise: 0, viability_paise: 0,
    floor_learners: 3, status: "gathering_learners", mentor_id: null, mentor_outline: null,
    expires_at: soon, visibility: "public", created_at: soon, updated_at: soon,
  });
}

const visibilityOf = (id: string) =>
  String(store.rows("sessions").find((s) => s.id === id)?.visibility);

beforeEach(seed);

describe("a partner setting visibility on their own class", () => {
  it("may narrow it while nobody holds a seat", async () => {
    const r = await callRpc(store, "set_session_visibility",
      { p_session_id: PUBLIC_SESSION, p_visibility: "roster" }, MENTOR);
    expect(r.error).toBeNull();
    expect(visibilityOf(PUBLIC_SESSION)).toBe("roster");
  });

  it("REFUSES to narrow once a seat is confirmed", async () => {
    // The rule that matters: somebody chose a class they could see. Moving
    // them into a private roster afterwards is not the partner's call.
    store.rows("session_participants").push(
      { session_id: PUBLIC_SESSION, user_id: LEARNER, seat_status: "confirmed", attended: false }
    );
    const r = await callRpc(store, "set_session_visibility",
      { p_session_id: PUBLIC_SESSION, p_visibility: "roster" }, MENTOR);
    expect(r.error?.message).toContain("CONFLICT");
    expect(visibilityOf(PUBLIC_SESSION)).toBe("public");
  });

  it("still allows WIDENING with seats held", async () => {
    // Nobody is harmed by their class becoming easier to find, so the
    // narrowing rule must not be implemented as "no changes after a sale".
    store.rows("session_participants").push(
      { session_id: HIDDEN_SESSION, user_id: LEARNER, seat_status: "confirmed", attended: false }
    );
    const r = await callRpc(store, "set_session_visibility",
      { p_session_id: HIDDEN_SESSION, p_visibility: "public" }, MENTOR);
    expect(r.error).toBeNull();
    expect(visibilityOf(HIDDEN_SESSION)).toBe("public");
  });

  it("counts only CONFIRMED seats, not reserved ones", async () => {
    // A reserved seat is an unpaid intention. Blocking on it would make a
    // private batch impossible to create the moment anybody clicked.
    store.rows("session_participants").push(
      { session_id: PUBLIC_SESSION, user_id: LEARNER, seat_status: "reserved", attended: false }
    );
    const r = await callRpc(store, "set_session_visibility",
      { p_session_id: PUBLIC_SESSION, p_visibility: "unlisted" }, MENTOR);
    expect(r.error).toBeNull();
  });

  it("REFUSES another partner", async () => {
    const r = await callRpc(store, "set_session_visibility",
      { p_session_id: PUBLIC_SESSION, p_visibility: "roster" }, OTHER_MENTOR);
    expect(r.error?.message).toContain("FORBIDDEN");
    expect(visibilityOf(PUBLIC_SESSION)).toBe("public");
  });

  it("REFUSES anonymous", async () => {
    const r = await callRpc(store, "set_session_visibility",
      { p_session_id: PUBLIC_SESSION, p_visibility: "roster" }, null);
    expect(r.error?.message).toContain("UNAUTHENTICATED");
  });

  it("REFUSES a value outside the three", async () => {
    for (const bad of ["secret", "private", "PUBLIC", ""]) {
      const r = await callRpc(store, "set_session_visibility",
        { p_session_id: PUBLIC_SESSION, p_visibility: bad }, MENTOR);
      expect(r.error?.message, `"${bad}" should be refused`).toContain("VALIDATION_FAILED");
    }
  });

  it("writes an audit row naming both ends of the change", async () => {
    await callRpc(store, "set_session_visibility",
      { p_session_id: PUBLIC_SESSION, p_visibility: "unlisted" }, MENTOR);
    const entry = store.rows("audit_log").find((a) => a.action === "session.visibility_changed");
    expect(entry).toBeTruthy();
    expect(entry?.metadata).toMatchObject({ from: "public", to: "unlisted" });
  });
});

describe("an admin setting visibility", () => {
  it("can restrict a class that already has paid seats", async () => {
    // The escape hatch for the rule above: an admin CAN do it, and leaves a
    // reason on the record explaining why somebody's class was changed.
    store.rows("session_participants").push(
      { session_id: PUBLIC_SESSION, user_id: LEARNER, seat_status: "confirmed", attended: false }
    );
    const r = await callRpc(store, "admin_set_visibility", {
      p_entity_type: "session", p_entity_id: PUBLIC_SESSION, p_visibility: "roster",
      p_reason: "Learner reported the batch was listed publicly by mistake",
    }, ADMIN);
    expect(r.error).toBeNull();
    expect(visibilityOf(PUBLIC_SESSION)).toBe("roster");
  });

  it("REFUSES an admin without the platform scope", async () => {
    const r = await callRpc(store, "admin_set_visibility", {
      p_entity_type: "session", p_entity_id: PUBLIC_SESSION, p_visibility: "roster",
      p_reason: "Trying this without the right scope",
    }, VERIFIER_ONLY);
    expect(r.error?.message).toContain("SCOPE_REQUIRED");
  });

  it("REFUSES a reason under ten characters", async () => {
    // Longer than the usual three: this overrides somebody else's decision
    // about their own class, and "fix" is not an account of why.
    const r = await callRpc(store, "admin_set_visibility", {
      p_entity_type: "session", p_entity_id: PUBLIC_SESSION, p_visibility: "roster", p_reason: "spam",
    }, ADMIN);
    expect(r.error?.message).toContain("REASON_REQUIRED");
    expect(visibilityOf(PUBLIC_SESSION)).toBe("public");
  });

  it("cascades a series to every one of its occurrences", async () => {
    // Otherwise a private batch has to be hidden once per sitting, and one
    // miss exposes the lot.
    for (const id of [PUBLIC_SESSION, HIDDEN_SESSION]) {
      const row = store.rows("sessions").find((s) => s.id === id)!;
      row.series_id = SERIES;
      row.visibility = "public";
    }
    const r = await callRpc(store, "admin_set_visibility", {
      p_entity_type: "series", p_entity_id: SERIES, p_visibility: "roster",
      p_reason: "College asked for the whole batch to be private",
    }, ADMIN);
    expect(r.error).toBeNull();
    expect(String(store.rows("session_series").find((s) => s.id === SERIES)?.visibility)).toBe("roster");
    expect(visibilityOf(PUBLIC_SESSION)).toBe("roster");
    expect(visibilityOf(HIDDEN_SESSION)).toBe("roster");
  });

  it("can hide a pool, which a learner cannot do for themselves", async () => {
    const r = await callRpc(store, "admin_set_visibility", {
      p_entity_type: "campaign", p_entity_id: CAMPAIGN, p_visibility: "unlisted",
      p_reason: "Reported for off-platform solicitation, under review",
    }, ADMIN);
    expect(r.error).toBeNull();
    expect(String(store.rows("campaigns").find((c) => c.id === CAMPAIGN)?.visibility)).toBe("unlisted");
  });

  it("REFUSES an entity type it does not know", async () => {
    const r = await callRpc(store, "admin_set_visibility", {
      p_entity_type: "mentor", p_entity_id: MENTOR, p_visibility: "roster",
      p_reason: "Not a thing that has visibility",
    }, ADMIN);
    expect(r.error?.message).toContain("VALIDATION_FAILED");
  });
});

describe("the listing queries", () => {
  /**
   * The half that actually protects a private batch. `unlisted` rows stay
   * READABLE on purpose — a shared link has to open — so nothing but these
   * filters keeps them out of discovery.
   */
  it("keeps a non-public class out of search", async () => {
    const before = await callRpc(store, "search_sessions", { p_query: "answer structure" }, LEARNER);
    const ids = (before.data as Row[]).map((r) => String(r.session_id));
    expect(ids).toContain(PUBLIC_SESSION);
    expect(ids, "the roster-only class must not be searchable").not.toContain(HIDDEN_SESSION);
  });

  it("stops returning a class the moment it is narrowed", async () => {
    // Non-vacuous: the same query, before and after one change. If the
    // filter were decorative both runs would look identical.
    const first = (await callRpc(store, "search_sessions", { p_query: "answer structure" }, LEARNER)).data as Row[];
    expect(first.map((r) => String(r.session_id))).toContain(PUBLIC_SESSION);

    await callRpc(store, "set_session_visibility",
      { p_session_id: PUBLIC_SESSION, p_visibility: "unlisted" }, MENTOR);

    const second = (await callRpc(store, "search_sessions", { p_query: "answer structure" }, LEARNER)).data as Row[];
    expect(second.map((r) => String(r.session_id))).not.toContain(PUBLIC_SESSION);
  });

  it("treats a row with no visibility value as public", async () => {
    // A mock CSV written before 148 has no such column. Reading absence as
    // "not public" would empty the entire catalogue offline — which is
    // exactly what happened on the first attempt at this.
    const row = store.rows("sessions").find((s) => s.id === PUBLIC_SESSION)!;
    delete row.visibility;
    const r = await callRpc(store, "search_sessions", { p_query: "answer structure" }, LEARNER);
    expect((r.data as Row[]).map((x) => String(x.session_id))).toContain(PUBLIC_SESSION);
  });
});
