/**
 * ═══════════════════════════════════════════════════════════════════════
 *  EDITING A CLASS OR A GROUP — migration 144
 * ═══════════════════════════════════════════════════════════════════════
 *  `/api/sessions/[id]` and `/api/campaigns/[id]` were GET-only, so a typo
 *  in a title was permanent and the only escape was cancelling — which for
 *  a paid class means refunding everybody over a spelling mistake.
 *
 *  The interesting question is not "can it be edited" but WHERE THE LINE
 *  SITS. Presentation is the owner's own words; terms are what a learner
 *  decided on. These tests pin that line, because it is the part that
 *  cannot be re-derived from the code six months from now.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./mock/rpc";
import { seededStore, type MockStore, type Row } from "./mock/store";

const OWNER = "00000000-0000-4000-8000-0000000ed001";
const STRANGER = "00000000-0000-4000-8000-0000000ed002";
const LEARNER = "00000000-0000-4000-8000-0000000ed003";
const ADMIN = "00000000-0000-4000-8000-0000000ed004";
const SESSION = "11111111-1111-4111-8111-0000000ed001";
const CAMPAIGN = "22222222-2222-4222-8222-0000000ed001";

let store: MockStore;

const rpc = (name: string, params: Record<string, unknown>, uid: string | null) =>
  callRpc(store, name, params, uid);

function seedSession(status = "scheduled"): void {
  store.rows("sessions").push({
    id: SESSION, mentor_id: OWNER, title: "Orignal titel with a typo",
    description: "First draft.", vertical_key: "bpsc", price_paise: 49900,
    status, language: "en", capacity: 10, floor_learners: 2,
    scheduled_at: new Date(Date.now() + 86_400_000).toISOString(),
    duration_minutes: 60, timezone: "Asia/Kolkata",
  } satisfies Row);
}

/** A captured seat, so the terms become settled. */
function paidSeat(): void {
  store.rows("payment_orders").push({
    id: "order-ed-1", session_id: SESSION, learner_id: LEARNER,
    amount_paise: 49900, status: "paid_held", refunded_paise: 0,
  } satisfies Row);
}

beforeEach(() => {
  store = seededStore();
  store.rows("profiles").push(
    { id: OWNER, full_name: "Owner Partner" } satisfies Row,
    { id: STRANGER, full_name: "Other Partner" } satisfies Row,
    { id: LEARNER, full_name: "Paying Learner" } satisfies Row,
    { id: ADMIN, full_name: "Staff", email: "staff@mentorpool.local", is_internal: true } satisfies Row,
  );
  store.rows("role_memberships").push(
    { user_id: OWNER, role: "mentor", status: "active" } satisfies Row,
    { user_id: STRANGER, role: "mentor", status: "active" } satisfies Row,
    { user_id: LEARNER, role: "learner", status: "active" } satisfies Row,
    { user_id: ADMIN, role: "admin", status: "active" } satisfies Row,
  );
  /**
   * ⚠️  THE SCOPE LIVES ON `admin_profiles.scopes`, NOT IN A GRANTS TABLE.
   *
   *     This first seeded `admin_scope_grants`, which does not exist, and
   *     six tests failed with SCOPE_REQUIRED. `admin_scopes` IS a real table
   *     but it is the CATALOGUE — the list of available scopes and their
   *     labels. What `has_scope` actually reads is an array column on the
   *     admin's own profile row.
   */
  store.rows("admin_profiles").push(
    { user_id: ADMIN, scopes: ["platform"], created_at: new Date().toISOString() } satisfies Row,
  );
  store.rows("campaigns").push({
    id: CAMPAIGN, originator_id: LEARNER, title: "Bank PO reasonning group",
    vertical_key: "bank_po", description: null, per_learner_paise: 29900,
    viability_paise: 150000, floor_learners: 3, status: "gathering_learners",
    expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString(),
  } satisfies Row);
});

describe("fixing your own words", () => {
  it("lets the owning partner fix a typo in the title", async () => {
    seedSession();
    const r = await rpc("update_session_details",
      { p_session_id: SESSION, p_title: "Original title, spelled right", p_description: "Second draft." }, OWNER);

    expect(r.error).toBeNull();
    const row = store.rows("sessions").find((s) => s.id === SESSION)!;
    expect(row.title).toBe("Original title, spelled right");
    expect(row.description).toBe("Second draft.");
  });

  /** Rule 6 — an edit to a class somebody may have booked is auditable. */
  it("writes an audit row carrying the previous title", async () => {
    seedSession();
    await rpc("update_session_details",
      { p_session_id: SESSION, p_title: "A corrected title", p_description: null }, OWNER);

    const entry = store.rows("audit_log").find((a) => a.action === "session.details_updated");
    expect(entry, "no audit row").toBeTruthy();
    expect((entry!.metadata as { title_before?: string }).title_before)
      .toBe("Orignal titel with a typo");
  });

  it("refuses a partner who does not run this class", async () => {
    seedSession();
    const r = await rpc("update_session_details",
      { p_session_id: SESSION, p_title: "Hijacked title", p_description: null }, STRANGER);
    expect(r.error?.message).toContain("FORBIDDEN");
    expect(store.rows("sessions").find((s) => s.id === SESSION)!.title)
      .toBe("Orignal titel with a typo");
  });

  it("refuses an anonymous caller", async () => {
    seedSession();
    const r = await rpc("update_session_details",
      { p_session_id: SESSION, p_title: "Anonymous edit", p_description: null }, null);
    expect(r.error?.message).toContain("UNAUTHENTICATED");
  });

  /**
   * A finished class is the record of what happened. Rewriting its title
   * changes what a learner's own history says they attended.
   */
  it("refuses to rewrite a class that is already over", async () => {
    for (const status of ["completed", "cancelled", "not_held", "mentor_no_show"]) {
      store = seededStore();
      store.rows("profiles").push({ id: OWNER, full_name: "Owner" } satisfies Row);
      store.rows("role_memberships").push({ user_id: OWNER, role: "mentor", status: "active" } satisfies Row);
      seedSession(status);
      const r = await rpc("update_session_details",
        { p_session_id: SESSION, p_title: "Retitled after the fact", p_description: null }, OWNER);
      expect(r.error?.message, status).toContain("SESSION_CLOSED");
    }
  });

  it("still allows a title fix on a class with paid seats", async () => {
    seedSession();
    paidSeat();
    const r = await rpc("update_session_details",
      { p_session_id: SESSION, p_title: "Spelling fixed after a sale", p_description: null }, OWNER);
    // Presentation is not a term. Money does not freeze a typo in place.
    expect(r.error).toBeNull();
  });
});

describe("changing what a learner agreed to", () => {
  it("lets platform staff correct the subject and price before anyone pays", async () => {
    seedSession();
    const r = await rpc("admin_update_session_terms", {
      p_session_id: SESSION, p_vertical: "ssc", p_price_paise: 29900,
      p_reason: "Partner filed under the wrong exam at creation.",
    }, ADMIN);

    expect(r.error).toBeNull();
    const row = store.rows("sessions").find((s) => s.id === SESSION)!;
    expect(row.vertical_key).toBe("ssc");
    expect(Number(row.price_paise)).toBe(29900);
  });

  /**
   * ⚠️  THE ASSERTION THIS MIGRATION EXISTS FOR.
   *
   *     Once a learner has paid, the price and subject are what they agreed
   *     to buy. Editing either would change the deal after the sale. The
   *     correct remedy — cancel, which refunds through the frozen policy —
   *     already exists, so this refuses rather than offering a way to force
   *     it through.
   */
  it("refuses once a seat is paid, and leaves both fields untouched", async () => {
    seedSession();
    paidSeat();
    const r = await rpc("admin_update_session_terms", {
      p_session_id: SESSION, p_vertical: "ssc", p_price_paise: 999900,
      p_reason: "Trying to reprice a class somebody already bought.",
    }, ADMIN);

    expect(r.error?.message).toContain("CONFLICT");
    const row = store.rows("sessions").find((s) => s.id === SESSION)!;
    expect(row.vertical_key, "subject moved").toBe("bpsc");
    expect(Number(row.price_paise), "price moved").toBe(49900);
  });

  it("refuses the owning partner — terms are not self-service", async () => {
    seedSession();
    const r = await rpc("admin_update_session_terms", {
      p_session_id: SESSION, p_vertical: "ssc", p_price_paise: 0,
      p_reason: "A partner trying to reprice their own class.",
    }, OWNER);
    expect(r.error?.message).toContain("FORBIDDEN");
  });

  it("demands a written reason of real length", async () => {
    seedSession();
    for (const reason of [undefined, "", "typo", "too short"]) {
      const r = await rpc("admin_update_session_terms",
        { p_session_id: SESSION, p_vertical: "ssc", p_price_paise: null, p_reason: reason }, ADMIN);
      expect(r.error?.message, JSON.stringify(reason)).toContain("REASON_REQUIRED");
    }
  });

  it("refuses a subject that is not an enabled track", async () => {
    seedSession();
    const r = await rpc("admin_update_session_terms", {
      p_session_id: SESSION, p_vertical: "not_a_real_track", p_price_paise: null,
      p_reason: "Pointing a class at a track that does not exist.",
    }, ADMIN);
    expect(r.error?.message).toContain("UNKNOWN_VERTICAL");
  });

  it("records the before and after in the audit row", async () => {
    seedSession();
    await rpc("admin_update_session_terms", {
      p_session_id: SESSION, p_vertical: "ssc", p_price_paise: 19900,
      p_reason: "Corrected on the partner's written request.",
    }, ADMIN);

    const entry = store.rows("audit_log").find((a) => a.action === "session.terms_updated")!;
    const meta = entry.metadata as Record<string, unknown>;
    expect(meta.vertical_before).toBe("bpsc");
    expect(meta.vertical_after).toBe("ssc");
    expect(meta.price_before).toBe(49900);
    expect(meta.price_after).toBe(19900);
    expect(entry.reason).toContain("written request");
  });
});

describe("a learner-formed group", () => {
  it("lets the learner who started it fix the title", async () => {
    const r = await rpc("update_campaign_details",
      { p_campaign_id: CAMPAIGN, p_title: "Bank PO reasoning group", p_description: "Weeknights." }, LEARNER);
    expect(r.error).toBeNull();
    expect(store.rows("campaigns").find((c) => c.id === CAMPAIGN)!.title)
      .toBe("Bank PO reasoning group");
  });

  it("refuses a learner who did not start it", async () => {
    const r = await rpc("update_campaign_details",
      { p_campaign_id: CAMPAIGN, p_title: "Somebody else's group", p_description: null }, STRANGER);
    expect(r.error?.message).toContain("FORBIDDEN");
  });

  /** A claimed pot is part of what the partner agreed to teach. */
  it("stops being editable once a partner has accepted", async () => {
    store.rows("campaigns").find((c) => c.id === CAMPAIGN)!.status = "mentor_accepted";
    const r = await rpc("update_campaign_details",
      { p_campaign_id: CAMPAIGN, p_title: "Changed after acceptance", p_description: null }, LEARNER);
    expect(r.error?.message).toContain("CAMPAIGN_CLOSED");
  });

  it("lets staff correct the group's subject and per-learner price", async () => {
    const r = await rpc("admin_update_campaign_terms", {
      p_campaign_id: CAMPAIGN, p_vertical: "ssc", p_per_learner_paise: 19900,
      p_reason: "Learner asked support to move this to the SSC track.",
    }, ADMIN);
    expect(r.error).toBeNull();
    const row = store.rows("campaigns").find((c) => c.id === CAMPAIGN)!;
    expect(row.vertical_key).toBe("ssc");
    expect(Number(row.per_learner_paise)).toBe(19900);
  });

  it("refuses staff without the platform scope", async () => {
    store.rows("admin_profiles").find((a) => a.user_id === ADMIN)!.scopes = [];
    const r = await rpc("admin_update_campaign_terms", {
      p_campaign_id: CAMPAIGN, p_vertical: "ssc", p_per_learner_paise: null,
      p_reason: "An admin without the platform scope should be refused.",
    }, ADMIN);
    expect(r.error?.message).toContain("SCOPE_REQUIRED");
  });
});
