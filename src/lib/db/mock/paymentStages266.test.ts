import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./rpc";
import { MockStore, type Row } from "./store";
import {
  MAX_PAYMENT_STAGES, PAYMENT_STAGE_LABEL_MAX, PAYMENT_STAGE_LABEL_MIN,
  paymentStageLabelRefusal, paymentStageLockRefusal,
} from "./paymentStagesRpc";
import {
  MAX_PAYMENT_STAGES as ZOD_MAX, PAYMENT_STAGE_LABEL_MAX as ZOD_LABEL_MAX,
  PAYMENT_STAGE_LABEL_MIN as ZOD_LABEL_MIN, addPaymentStageSchema, updatePaymentStageSchema,
} from "@/lib/api/validation";
import { indianFinancialYear } from "@/lib/format/financialYear";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  266 — THE MOCK'S COPY OF THREE RULES THAT LIVE IN POSTGRES
 * ═══════════════════════════════════════════════════════════════════════
 *  A. A class's partner authors its payment stages: tranche = position,
 *     1..n, at most 12; frozen once the class begins or a stage is settled;
 *     once a learner has paid, add and link only. Behind the flag.
 *  B. A dispute upheld and a flagged exit refund what is still UNRESERVED —
 *     never past what was paid, and never blocked by a refund on its way.
 *  C. TDS reads the Indian calendar.
 *
 *  ⚠️  THE MOCK, NOT POSTGRES. `pglite/paymentStages266.test.ts` drives the
 *      real functions as the real roles; migration 266's PROOFS 1–4 drive
 *      them on apply. The last block pins this module's sentences to the SQL.
 */

const PARTNER = "00000000-0000-4000-8000-000000266a01";
const PARTNER2 = "00000000-0000-4000-8000-000000266a02";
const STRANGER = "00000000-0000-4000-8000-000000266b01";
const LEARNER = "00000000-0000-4000-8000-000000266b02";
const LEARNER2 = "00000000-0000-4000-8000-000000266b03";
const LEARNER3 = "00000000-0000-4000-8000-000000266b04";
const ADMIN = "00000000-0000-4000-8000-000000266c01";

const CLASS = "11111111-1111-4111-8111-000000266001";
const CLASS2 = "11111111-1111-4111-8111-000000266002";
const RAN = "11111111-1111-4111-8111-000000266003";
const FLAGGED = "11111111-1111-4111-8111-000000266004";
const PART1 = "22222222-2222-4222-8222-000000266001";
const PART2 = "22222222-2222-4222-8222-000000266002";
const PARTX = "22222222-2222-4222-8222-000000266003";

const HOUR = 3_600_000;
const at = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();

let store: MockStore;

const rpc = (name: string, params: Record<string, unknown>, uid: string | null = PARTNER) =>
  callRpc(store, name, params, uid);
const add = (label: string, chapterId: string | null = null, uid: string | null = PARTNER, session = CLASS, reason: string | null = null) =>
  rpc("add_payment_stage", { p_session_id: session, p_label: label, p_chapter_id: chapterId, p_reason: reason }, uid);
const stageIdOf = (r: { data: unknown }) => String((r.data as { stage_id: string }).stage_id);
const stagesOf = (session: string) =>
  store.rows("session_deliverables")
    .filter((d) => d.session_id === session)
    .sort((a, b) => Number(a.tranche) - Number(b.tranche));
const auditOf = (action: string) => store.rows("audit_log").filter((a) => a.action === action);

function setFlag(key: string, rollout: "all" | "none"): void {
  const rows = store.rows("feature_flags");
  const existing = rows.find((f) => f.key === key);
  const patch = { enabled: rollout === "all", rollout };
  if (existing) { Object.assign(existing, patch); return; }
  rows.push({
    key, description: `test: ${key}`, label: key, category: "money", risk_level: "medium",
    lifecycle: "beta", is_guardrail: false, is_connected: true, parent_key: null,
    learner_enabled: null, mentor_enabled: null, anonymous_enabled: null, ...patch,
  } satisfies Row);
}

beforeEach(() => {
  store = new MockStore(false, true);
  const push = (table: string, rows: Row[]) => store.rows(table).push(...rows);

  push("profiles", [
    { id: PARTNER, full_name: "Partner One" }, { id: PARTNER2, full_name: "Partner Two" },
    { id: STRANGER, full_name: "Passer By" }, { id: LEARNER, full_name: "Ravi Learner" },
    { id: LEARNER2, full_name: "Priya Learner" }, { id: LEARNER3, full_name: "Asha Learner" },
    { id: ADMIN, full_name: "Staff Admin", email: "admin@staff.local", is_internal: true },
  ]);
  push("role_memberships", [
    { user_id: PARTNER, role: "mentor", status: "active" },
    { user_id: PARTNER2, role: "mentor", status: "active" },
    { user_id: STRANGER, role: "learner", status: "active" },
    { user_id: LEARNER, role: "learner", status: "active" },
    { user_id: LEARNER2, role: "learner", status: "active" },
    { user_id: LEARNER3, role: "learner", status: "active" },
    { user_id: ADMIN, role: "admin", status: "active" },
  ]);
  push("admin_profiles", [{ user_id: ADMIN, granted_by: ADMIN, scopes: ["finance"] }]);

  const session = (id: string, mentor: string, status: string, hours: number): Row => ({
    id, mentor_id: mentor, title: `266 ${id.slice(-3)}`, status, vertical_key: "bpsc",
    price_paise: 100000, timezone: "Asia/Kolkata", capacity: 10, duration_minutes: 120,
    scheduled_at: at(hours), series_id: null,
  });
  push("sessions", [
    session(CLASS, PARTNER, "scheduled", 120),
    session(CLASS2, PARTNER2, "scheduled", 144),
    { ...session(RAN, PARTNER, "completed", -5), completed_at: at(-3) },
    { ...session(FLAGGED, PARTNER2, "scheduled", 96), flagged_for_review_at: at(-1), flagged_reason: "under review" },
  ]);
  push("session_chapters", [
    { id: PART1, session_id: CLASS, title: "Part one", sort_order: 1, price_paise: 50000, duration_minutes: 60 },
    { id: PART2, session_id: CLASS, title: "Part two", sort_order: 2, price_paise: 50000, duration_minutes: 60 },
    { id: PARTX, session_id: CLASS2, title: "Other part", sort_order: 1, price_paise: 100000, duration_minutes: 60 },
  ]);
  push("session_participants", [
    { session_id: CLASS, user_id: LEARNER, seat_status: "confirmed" },
    { session_id: RAN, user_id: LEARNER, seat_status: "confirmed" },
    { session_id: RAN, user_id: LEARNER3, seat_status: "confirmed" },
    { session_id: FLAGGED, user_id: LEARNER2, seat_status: "confirmed" },
  ]);
  setFlag("enablePaymentStageAuthoring", "all");
});

const order = (id: string, sessionId: string, learner: string, mentor: string): Row => ({
  id, session_id: sessionId, learner_id: learner, payer_user_id: learner, mentor_id: mentor,
  gateway_order_id: `gw_${id.slice(-4)}`, gateway: "mock", amount_paise: 100000,
  platform_fee_paise: 0, mentor_amount_paise: 100000, status: "paid_held", refunded_paise: 0,
  paid_at: at(-1), created_at: at(-1),
});
const pendingRefund = (orderId: string, amount: number): Row => ({
  id: `rf-${orderId.slice(-4)}`, order_id: orderId, gateway_refund_id: null, amount_paise: amount,
  reason: "an earlier goodwill refund still on its way", status: "pending", requested_by: null,
  created_at: at(-1), processed_at: null, reason_code: "admin_discretion",
  intent_key: `pending-${orderId.slice(-4)}`, payee_user_id: null,
});

describe("266 A — a partner authors payment stages", () => {
  it("numbers stages 1..n in the order added, trims the name, and audits each", async () => {
    const s1 = stageIdOf(await add("  Week one notes  "));
    const s2 = stageIdOf(await add("Week two notes", PART2));
    const r3 = await add("Full mock test with feedback");
    const s3 = stageIdOf(r3);

    expect(r3.error).toBeNull();
    expect(stagesOf(CLASS).map((d) => [d.id, d.tranche, d.sort_order])).toEqual([[s1, 1, 0], [s2, 2, 1], [s3, 3, 2]]);
    expect(stagesOf(CLASS)[0]!.label).toBe("Week one notes");
    expect(stagesOf(CLASS)[1]!.chapter_id).toBe(PART2);
    const snapshot = r3.data as { stages: unknown[]; authoring: Record<string, unknown>; changed: boolean };
    expect(snapshot.stages).toHaveLength(3);
    expect(snapshot.authoring).toMatchObject({ can_restructure: true, money_held: false, stage_count: 3 });
    expect(snapshot.changed).toBe(true);
    expect(auditOf("payment_stage.added").filter((a) => a.actor_id === PARTNER && a.actor_role === "mentor")).toHaveLength(3);
  });

  it("renames, reorders, links, unlinks and removes — tranches stay 1..n", async () => {
    const s1 = stageIdOf(await add("Week one notes"));
    const s2 = stageIdOf(await add("Week two notes"));
    const s3 = stageIdOf(await add("Full mock test"));

    expect((await rpc("rename_payment_stage", { p_stage_id: s1, p_label: "Week one notes and key" })).error).toBeNull();
    expect((await rpc("rename_payment_stage", { p_stage_id: s1, p_label: "Week one notes and key" })).data)
      .toMatchObject({ changed: false });
    expect(auditOf("payment_stage.renamed")).toHaveLength(1);

    expect((await rpc("move_payment_stage", { p_stage_id: s3, p_position: 1 })).error).toBeNull();
    expect(stagesOf(CLASS).map((d) => d.id)).toEqual([s3, s1, s2]);
    expect(stagesOf(CLASS).every((d) => Number(d.sort_order) === Number(d.tranche) - 1)).toBe(true);
    expect((await rpc("move_payment_stage", { p_stage_id: s3, p_position: 4 })).error?.message).toMatch(/^VALIDATION_FAILED/);

    expect((await rpc("link_payment_stage_part", { p_stage_id: s1, p_chapter_id: PART1 })).error).toBeNull();
    expect((await rpc("link_payment_stage_part", { p_stage_id: s1, p_chapter_id: PARTX })).error?.message)
      .toMatch(/^PART_NOT_IN_CLASS/);
    expect((await rpc("link_payment_stage_part", { p_stage_id: s1, p_chapter_id: null })).error).toBeNull();
    expect(stagesOf(CLASS).find((d) => d.id === s1)!.chapter_id).toBeNull();
    expect(auditOf("payment_stage.part_linked")).toHaveLength(1);
    expect(auditOf("payment_stage.part_unlinked")).toHaveLength(1);

    expect((await rpc("remove_payment_stage", { p_stage_id: s1 })).error).toBeNull();
    expect(stagesOf(CLASS).map((d) => [d.id, d.tranche])).toEqual([[s3, 1], [s2, 2]]);
    expect(auditOf("payment_stage.removed")[0]!.metadata).toMatchObject({ label: "Week one notes and key" });
  });

  it("refuses names the database refuses", async () => {
    expect((await add("ab")).error?.message).toMatch(/^VALIDATION_FAILED/);
    expect((await add("x".repeat(121))).error?.message).toMatch(/^VALIDATION_FAILED/);
    expect((await add("Call me on 9876543210 for notes")).error?.message).toMatch(/^CONTACT_DETAILS_NOT_ALLOWED/);
    expect((await add("x".repeat(120))).error).toBeNull();
    expect(stagesOf(CLASS)).toHaveLength(1);
  });

  it("refuses a stranger at every door, and staff without a reason", async () => {
    const s1 = stageIdOf(await add("Week one notes"));
    expect((await add("From a stranger", null, STRANGER)).error?.message).toMatch(/^FORBIDDEN/);
    expect((await rpc("remove_payment_stage", { p_stage_id: s1 }, STRANGER)).error?.message).toMatch(/^FORBIDDEN/);
    expect((await rpc("payment_stage_authoring_state", { p_session_id: CLASS }, STRANGER)).error?.message).toMatch(/^FORBIDDEN/);
    expect((await add("No caller", null, null)).error?.message).toMatch(/^UNAUTHENTICATED/);

    expect((await add("Staff, no reason", null, ADMIN, CLASS, "too short")).error?.message).toMatch(/^REASON_REQUIRED/);
    const staff = await add("Staff, on request", null, ADMIN, CLASS, "The partner asked support to add it");
    expect(staff.error).toBeNull();
    expect(auditOf("payment_stage.added").find((a) => a.entity_id === stageIdOf(staff))).toMatchObject({
      actor_role: "admin", actor_id: ADMIN, reason: "The partner asked support to add it",
    });
  });

  it("once a learner has paid: add and link stay open; rename, move and remove close", async () => {
    stageIdOf(await add("Week one notes"));
    const s2 = stageIdOf(await add("Week two notes"));
    store.rows("payment_orders").push(order("33333333-3333-4333-8333-000000266001", CLASS, LEARNER, PARTNER));

    const state = (await rpc("payment_stage_authoring_state", { p_session_id: CLASS })).data as { authoring: Record<string, unknown> };
    expect(state.authoring).toMatchObject({
      money_held: true, can_restructure: false, can_add: true, can_link: true, locked_by: "money_held",
    });
    for (const [name, params] of [
      ["remove_payment_stage", { p_stage_id: s2 }],
      ["rename_payment_stage", { p_stage_id: s2, p_label: "Renamed after payment" }],
      ["move_payment_stage", { p_stage_id: s2, p_position: 1 }],
    ] as const) {
      expect((await rpc(name, params)).error?.message, name).toMatch(/^PAYMENT_STAGES_LOCKED_PAID/);
    }
    const extra = await add("Extra revision session");
    expect(extra.error).toBeNull();
    expect(stagesOf(CLASS).map((d) => d.tranche)).toEqual([1, 2, 3]);
    expect((await rpc("link_payment_stage_part", { p_stage_id: s2, p_chapter_id: PART2 })).error).toBeNull();
  });

  it("a series order covering the class counts as money held", async () => {
    const SERIES = "44444444-4444-4444-8444-000000266001";
    store.rows("sessions").find((s) => s.id === CLASS)!.series_id = SERIES;
    const seriesOrder = order("33333333-3333-4333-8333-000000266009", "11111111-1111-4111-8111-000000266999", LEARNER, PARTNER);
    store.rows("payment_orders").push(seriesOrder);
    store.rows("series_enrolments").push({ id: "se-1", series_id: SERIES, learner_id: LEARNER, order_id: seriesOrder.id, sessions_covered: 4 });
    const s1 = stageIdOf(await add("Week one notes"));
    expect((await rpc("remove_payment_stage", { p_stage_id: s1 })).error?.message).toMatch(/^PAYMENT_STAGES_LOCKED_PAID/);
  });

  it("once the class has begun nothing changes, and once a stage is disputed neither", async () => {
    const s1 = stageIdOf(await add("Week one notes"));
    store.rows("sessions").find((s) => s.id === CLASS)!.scheduled_at = at(-0.2);
    expect((await add("After the start")).error?.message).toMatch(/^PAYMENT_STAGES_LOCKED_BEGUN/);
    expect((await rpc("link_payment_stage_part", { p_stage_id: s1, p_chapter_id: PART1 })).error?.message)
      .toMatch(/^PAYMENT_STAGES_LOCKED_BEGUN/);
    expect((await rpc("remove_payment_stage", { p_stage_id: s1 })).error?.message).toMatch(/^PAYMENT_STAGES_LOCKED_BEGUN/);

    const t1 = stageIdOf(await add("Second class stage one", null, PARTNER2, CLASS2));
    store.rows("session_disputes").push({ id: "d-1", session_id: CLASS2, tranche: 1, status: "gathering", paid_learners: 1, votes: 1 });
    expect((await rpc("remove_payment_stage", { p_stage_id: t1 }, PARTNER2)).error?.message)
      .toMatch(/^PAYMENT_STAGES_LOCKED_DELIVERED/);
  });

  it("twelve stages and no more", async () => {
    for (let n = 1; n <= MAX_PAYMENT_STAGES; n++) {
      expect((await add(`Stage ${n} of the plan`, null, PARTNER2, CLASS2)).error).toBeNull();
    }
    expect((await add("A thirteenth stage", null, PARTNER2, CLASS2)).error?.message).toMatch(/^PAYMENT_STAGE_LIMIT/);
    expect(stagesOf(CLASS2).map((d) => d.tranche)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
  });

  it("numbers legacy stages in the order shown before adding, while nothing is paid", async () => {
    store.rows("session_deliverables").push(
      { id: "legacy-b", session_id: CLASS, label: "Second", sort_order: 5, tranche: null, created_at: at(-10) },
      { id: "legacy-a", session_id: CLASS, label: "First", sort_order: 1, tranche: 7, created_at: at(-10) },
    );
    expect((await add("Third")).error).toBeNull();
    expect(stagesOf(CLASS).map((d) => [d.id, d.tranche])).toEqual([["legacy-a", 1], ["legacy-b", 2], [expect.any(String), 3]]);
  });

  it("refuses everything with the switch off", async () => {
    setFlag("enablePaymentStageAuthoring", "none");
    expect((await add("With the switch off")).error?.message).toMatch(/^FEATURE_DISABLED/);
    expect((await rpc("payment_stage_authoring_state", { p_session_id: CLASS })).error?.message).toMatch(/^FEATURE_DISABLED/);
    expect(stagesOf(CLASS)).toHaveLength(0);
  });
});

describe("266 B — no refund path looks past what is already on its way", () => {
  const O_HELD = "33333333-3333-4333-8333-000000266101";
  const O_CLEAN = "33333333-3333-4333-8333-000000266102";
  const O_FLAG = "33333333-3333-4333-8333-000000266103";
  const owed = (orderId: string) => store.rows("refunds")
    .filter((r) => r.order_id === orderId && (r.status === "pending" || r.status === "processed"))
    .reduce((s, r) => s + Number(r.amount_paise), 0);

  beforeEach(() => {
    store.rows("payment_orders").push(
      order(O_HELD, RAN, LEARNER, PARTNER), order(O_CLEAN, RAN, LEARNER3, PARTNER), order(O_FLAG, FLAGGED, LEARNER2, PARTNER2));
    store.rows("refunds").push(pendingRefund(O_HELD, 30000), pendingRefund(O_FLAG, 40000));
    store.rows("session_disputes").push({ id: "dispute-266", session_id: RAN, tranche: 1, status: "open", paid_learners: 2, votes: 2 });
  });

  it("an upheld dispute refunds the unreserved remainder of each order, exactly", async () => {
    const r = await rpc("resolve_dispute",
      { p_dispute_id: "dispute-266", p_direction: "learners", p_reason: "Upheld: it was not delivered" }, ADMIN);
    expect(r.error).toBeNull();
    expect(r.data).toMatchObject({ status: "upheld_learners", refunded_paise: 170000 });
    expect(owed(O_HELD)).toBe(100000);
    expect(owed(O_CLEAN)).toBe(100000);
    expect(store.rows("refunds").find((x) => x.order_id === O_HELD && x.intent_key === "dispute:dispute-266")!.amount_paise)
      .toBe(70000);
  });

  it("a flagged exit refunds what is left beside the pending refund, keyed and audited", async () => {
    const r = await rpc("exit_flagged_session", { p_session_id: FLAGGED }, LEARNER2);
    expect(r.error).toBeNull();
    expect(r.data).toMatchObject({ refunded: 1, refund_queued_paise: 60000 });
    expect(owed(O_FLAG)).toBe(100000);
    expect(store.rows("refunds").some((x) => x.intent_key === `flagged_exit:${FLAGGED}:${LEARNER2}` && x.amount_paise === 60000)).toBe(true);
    expect(store.rows("session_participants").find((p) => p.session_id === FLAGGED && p.user_id === LEARNER2)!.seat_status).toBe("released");
    expect(auditOf("session.flagged_exit")[0]).toMatchObject({ actor_id: LEARNER2, entity_id: FLAGGED });
    expect((await rpc("exit_flagged_session", { p_session_id: FLAGGED }, LEARNER2)).error?.message).toBe("NOT_A_PARTICIPANT");
  });
});

describe("266 C — TDS reads the Indian calendar", () => {
  const MENTOR = PARTNER;

  beforeEach(() => {
    store.rows("tax_rates").push({
      id: "tds-266", kind: "tds", code: "194J", label: "TDS", rate_bps: 1000, threshold_paise: 3000000,
      effective_from: "2026-04-01", effective_to: null, note: "test rate",
    });
  });

  it("computes in India's year", async () => {
    const r = await rpc("compute_payout_tds", { p_mentor_id: MENTOR, p_gross_paise: 1000 }, null);
    expect((r.data as { financial_year: string }).financial_year).toBe(indianFinancialYear());
  });

  it("puts a payout at 00:15 IST on 1 April in the new year on the statement", async () => {
    store.rows("payouts").push(
      { id: "po-a", mentor_id: MENTOR, session_id: null, order_id: null, amount_paise: 1000, tds_paise: 0, net_paise: 1000, tranche: 1, status: "paid", paid_at: "2027-03-31T18:00:00.000Z" },
      { id: "po-b", mentor_id: MENTOR, session_id: null, order_id: null, amount_paise: 2000, tds_paise: 0, net_paise: 2000, tranche: 1, status: "paid", paid_at: "2027-03-31T18:45:00.000Z" },
    );
    const before = await rpc("earnings_statement", { p_mentor_id: MENTOR, p_financial_year: "2026-27" }, MENTOR);
    const after = await rpc("earnings_statement", { p_mentor_id: MENTOR, p_financial_year: "2027-28" }, MENTOR);
    expect((before.data as { gross_paise: number }).gross_paise).toBe(1000);
    expect((after.data as { gross_paise: number }).gross_paise).toBe(2000);
  });
});

describe("266 — the rules are the same rules in every layer", () => {
  it("the Zod boundary and the mock agree on the limits", () => {
    expect([ZOD_LABEL_MIN, ZOD_LABEL_MAX, ZOD_MAX]).toEqual([PAYMENT_STAGE_LABEL_MIN, PAYMENT_STAGE_LABEL_MAX, MAX_PAYMENT_STAGES]);
    expect(addPaymentStageSchema.safeParse({ label: "  ab  " }).success).toBe(false);
    expect(addPaymentStageSchema.safeParse({ label: "Week one", chapterId: null }).success).toBe(true);
    expect(updatePaymentStageSchema.safeParse({ action: "move", position: 13 }).success).toBe(false);
    expect(updatePaymentStageSchema.safeParse({ action: "link", chapterId: null }).success).toBe(true);
    expect(updatePaymentStageSchema.safeParse({ action: "delete" }).success).toBe(false);
  });

  it("the mock's refusal sentences are the migration's, word for word", () => {
    const dir = join(process.cwd(), "supabase", "migrations");
    const file = readdirSync(dir).find((f) => f.startsWith("266_"));
    expect(file, "migration 266 is missing").toBeDefined();
    const sql = readFileSync(join(dir, file!), "utf8").replace(/''/g, "'");

    const locked = { class_begun: false, stage_settled: false, money_held: true, stage_count: 3, max_stages: 12, numbered: true };
    const sentences = [
      paymentStageLockRefusal({ ...locked, class_begun: true }, "add"),
      paymentStageLockRefusal({ ...locked, stage_settled: true }, "add"),
      paymentStageLockRefusal(locked, "restructure"),
      paymentStageLockRefusal({ ...locked, numbered: false }, "add"),
      paymentStageLockRefusal({ ...locked, money_held: false, stage_count: 12 }, "add"),
      paymentStageLabelRefusal("ab"),
      paymentStageLabelRefusal("x".repeat(121)),
      paymentStageLabelRefusal("Call me on 9876543210"),
    ];
    for (const sentence of sentences) {
      expect(sentence).not.toBeNull();
      expect(sql, String(sentence)).toContain(String(sentence));
    }
    // Fail closed: a missing fact reads as locked.
    expect(paymentStageLockRefusal({}, "link")).toMatch(/^PAYMENT_STAGES_LOCKED_BEGUN/);
    expect(paymentStageLockRefusal(null, "add")).toMatch(/^NOT_FOUND/);
  });
});
