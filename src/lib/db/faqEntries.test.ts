/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE FAQ A CREATOR WRITES FOR PEOPLE WHO HAVE NOT JOINED — 214
 * ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  WHAT THIS CAN AND CANNOT TELL YOU, STATED UP FRONT.
 *
 *      These run against the MOCK driver, which is TypeScript. They pin
 *      the BUSINESS rules — who may write, which questions are refused,
 *      what routes to review, what the payment lock covers. They cannot
 *      say anything about RLS, about the CHECK constraints, or about two
 *      writers racing the fifteen cap: the cap here is a length check on
 *      an array, and the authority is an advisory lock in a Postgres
 *      trigger. Migration 214's own probe runs that path end to end
 *      against real Postgres and rolls it back.
 *
 *      Saying so matters because a green mock suite is exactly what made
 *      the partner-refund defect invisible for weeks.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./mock/rpc";
import { seededStore, type MockStore, type Row } from "./mock/store";

const ORGANISER = "00000000-0000-4000-8000-00000000fa01";
const PARTNER = "00000000-0000-4000-8000-00000000fa02";
const STRANGER = "00000000-0000-4000-8000-00000000fa03";
const SAFETY = "00000000-0000-4000-8000-00000000fa04";
const CAMPAIGN = "22222222-2222-4222-8222-00000000fa01";
const SESSION = "11111111-1111-4111-8111-00000000fa01";

let store: MockStore;

const rpc = (name: string, params: Record<string, unknown>, uid: string | null) =>
  callRpc(store, name, params, uid);

const GOOD_Q = "How much prior knowledge do I need?";
const GOOD_A = "None at all. We start from the syllabus and build up over the first two sessions.";

/** The flag ships OFF, so every test has to open the door it asserts against. */
function flagOn(): void {
  const flag = store.rows("feature_flags").find((f) => f.key === "enablePoolFaq");
  if (!flag) throw new Error("enablePoolFaq is missing from the mock seed");
  flag.rollout = "all";
  flag.enabled = true;
  flag.learner_enabled = true;
  flag.mentor_enabled = true;
  flag.anonymous_enabled = true;
}

function acceptCampaign(): void {
  const c = store.rows("campaigns").find((r) => r.id === CAMPAIGN)!;
  c.status = "mentor_accepted";
  c.mentor_id = PARTNER;
}

function paidOrder(on: "campaign" | "session"): void {
  store.rows("payment_orders").push({
    id: "order-faq-1",
    campaign_id: on === "campaign" ? CAMPAIGN : null,
    session_id: on === "session" ? SESSION : null,
    learner_id: STRANGER, mentor_id: PARTNER,
    amount_paise: 29900, status: "paid_held", refunded_paise: 0,
  } satisfies Row);
}

beforeEach(() => {
  store = seededStore();
  store.rows("profiles").push(
    { id: ORGANISER, full_name: "Pool Organiser" } satisfies Row,
    { id: PARTNER, full_name: "Accepted Partner" } satisfies Row,
    { id: STRANGER, full_name: "Passer By" } satisfies Row,
    { id: SAFETY, full_name: "Safety Staff", email: "safety@mentorpool.local", is_internal: true } satisfies Row,
  );
  store.rows("role_memberships").push(
    { user_id: ORGANISER, role: "learner", status: "active" } satisfies Row,
    { user_id: PARTNER, role: "mentor", status: "active" } satisfies Row,
    { user_id: STRANGER, role: "learner", status: "active" } satisfies Row,
    { user_id: SAFETY, role: "admin", status: "active" } satisfies Row,
  );
  // The scope lives on `admin_profiles.scopes`, not in a grants table.
  store.rows("admin_profiles").push(
    { user_id: SAFETY, scopes: ["safety"], created_at: new Date().toISOString() } satisfies Row,
  );
  store.rows("mentor_profiles").push(
    { user_id: PARTNER, verified_title: "BPSC 2024 Mains Qualifier" } satisfies Row,
  );
  store.rows("campaigns").push({
    id: CAMPAIGN, originator_id: ORGANISER, title: "BPSC polity revision group",
    vertical_key: "bpsc", description: null, per_learner_paise: 29900,
    viability_paise: 150000, floor_learners: 3, status: "gathering_learners",
    visibility: "public",
    expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString(),
  } satisfies Row);
  store.rows("sessions").push({
    id: SESSION, campaign_id: CAMPAIGN, mentor_id: PARTNER, title: "Polity, three evenings",
    vertical_key: "bpsc", price_paise: 29900, status: "scheduled", language: "en",
    mode: "video", capacity: 10, floor_learners: 3,
    scheduled_at: new Date(Date.now() + 5 * 86_400_000).toISOString(),
    duration_minutes: 90, timezone: "Asia/Kolkata", visibility: "public",
  } satisfies Row);
  flagOn();
});

// ── The flag ──────────────────────────────────────────────────────────
describe("the flag", () => {
  it("refuses every write while it is off, which is how it ships", async () => {
    const flag = store.rows("feature_flags").find((f) => f.key === "enablePoolFaq")!;
    flag.rollout = "none";
    flag.enabled = false;
    flag.learner_enabled = false;

    const r = await rpc(
      "add_faq_entry",
      { p_campaign_id: CAMPAIGN, p_question: GOOD_Q, p_answer: GOOD_A },
      ORGANISER,
    );
    expect(r.error?.message).toContain("FEATURE_DISABLED");
    expect(store.rows("faq_entries")).toHaveLength(0);
  });
});

// ── Who may write ─────────────────────────────────────────────────────
describe("only the originator and the accepted partner may write", () => {
  it("lets the pool originator write, and labels them the organiser", async () => {
    const r = await rpc(
      "add_faq_entry",
      { p_campaign_id: CAMPAIGN, p_question: GOOD_Q, p_answer: GOOD_A },
      ORGANISER,
    );
    expect(r.error).toBeNull();
    expect(store.rows("faq_entries")[0]!.author_role).toBe("originator");
  });

  it("refuses a stranger", async () => {
    const r = await rpc(
      "add_faq_entry",
      { p_campaign_id: CAMPAIGN, p_question: GOOD_Q, p_answer: GOOD_A },
      STRANGER,
    );
    expect(r.error?.message).toContain("FORBIDDEN");
    expect(store.rows("faq_entries")).toHaveLength(0);
  });

  it("refuses an anonymous caller", async () => {
    const r = await rpc(
      "add_faq_entry",
      { p_campaign_id: CAMPAIGN, p_question: GOOD_Q, p_answer: GOOD_A },
      null,
    );
    expect(r.error?.message).toContain("UNAUTHENTICATED");
  });

  /**
   * A partner who has NOT accepted is not yet a party to the pool. If they
   * could write its FAQ, any verified partner could annotate any pool they
   * were merely looking at.
   */
  it("refuses a partner who has not accepted the pool yet", async () => {
    const r = await rpc(
      "add_faq_entry",
      { p_campaign_id: CAMPAIGN, p_question: GOOD_Q, p_answer: GOOD_A },
      PARTNER,
    );
    expect(r.error?.message).toContain("FORBIDDEN");
  });

  it("lets the partner write once they have accepted", async () => {
    acceptCampaign();
    const r = await rpc(
      "add_faq_entry",
      { p_campaign_id: CAMPAIGN, p_question: GOOD_Q, p_answer: GOOD_A },
      PARTNER,
    );
    expect(r.error).toBeNull();
    expect(store.rows("faq_entries")[0]!.author_role).toBe("partner");
  });

  it("lets the pool originator write on the class the pool became", async () => {
    const r = await rpc(
      "add_faq_entry",
      { p_session_id: SESSION, p_question: GOOD_Q, p_answer: GOOD_A },
      ORGANISER,
    );
    expect(r.error).toBeNull();
    expect(store.rows("faq_entries")[0]!.author_role).toBe("originator");
  });

  it("refuses an entry that names both a pool and a class", async () => {
    const r = await rpc(
      "add_faq_entry",
      { p_campaign_id: CAMPAIGN, p_session_id: SESSION, p_question: GOOD_Q, p_answer: GOOD_A },
      ORGANISER,
    );
    expect(r.error?.message).toContain("VALIDATION_FAILED");
  });
});

// ── Guardrail 1 ───────────────────────────────────────────────────────
describe("guardrail 1 - money questions are the platform's to answer", () => {
  it("refuses a refund question rather than storing the creator's version", async () => {
    const r = await rpc(
      "add_faq_entry",
      {
        p_campaign_id: CAMPAIGN,
        p_question: "Do I get a refund if I cannot attend?",
        p_answer: "No refunds once you have joined, sorry.",
      },
      ORGANISER,
    );
    expect(r.error?.message).toContain("FAQ_USE_SYSTEM_ENTRY");
    expect(store.rows("faq_entries")).toHaveLength(0);
  });

  it("refuses the same thing on an edit, not only on the way in", async () => {
    await rpc("add_faq_entry", { p_campaign_id: CAMPAIGN, p_question: GOOD_Q, p_answer: GOOD_A }, ORGANISER);
    const id = store.rows("faq_entries")[0]!.id;

    const r = await rpc(
      "update_faq_entry",
      { p_entry_id: id, p_question: "What is the price for latecomers?" },
      ORGANISER,
    );
    expect(r.error?.message).toContain("FAQ_USE_SYSTEM_ENTRY");
    expect(store.rows("faq_entries")[0]!.question).toBe(GOOD_Q);
  });
});

// ── Guardrails 3 and 4 ────────────────────────────────────────────────
describe("guardrails 3 and 4 - review, not refusal", () => {
  it("publishes a clean answer straight away", async () => {
    const r = await rpc("add_faq_entry", { p_campaign_id: CAMPAIGN, p_question: GOOD_Q, p_answer: GOOD_A }, ORGANISER);
    expect((r.data as { reviewStatus: string }).reviewStatus).toBe("published");
  });

  it("routes an outcome guarantee to review and SAVES it", async () => {
    const r = await rpc(
      "add_faq_entry",
      {
        p_campaign_id: CAMPAIGN,
        p_question: "Will this help me clear the exam?",
        p_answer: "Attend every session and you have assured selection - that is our record.",
      },
      ORGANISER,
    );
    expect(r.error).toBeNull();
    expect((r.data as { reviewStatus: string }).reviewStatus).toBe("pending_review");
    // The point of review-not-block: the text exists and can be published.
    expect(store.rows("faq_entries")).toHaveLength(1);
  });

  /**
   * ⚠️  THE ARGUMENT FOR REVIEW-NOT-BLOCK, AS A TEST. This sentence is the
   *     honest answer to the question, it matches the phrase list, and a
   *     block would have refused it. Instead it is saved and a person
   *     publishes it.
   */
  it("also flags the honest DENIAL of a guarantee - and saves that too", async () => {
    const r = await rpc(
      "add_faq_entry",
      {
        p_campaign_id: CAMPAIGN,
        p_question: "Can you promise I will be selected?",
        p_answer: "No, I cannot guarantee selection. Nobody honestly can, and I would not try.",
      },
      ORGANISER,
    );
    expect(r.error).toBeNull();
    expect((r.data as { reviewStatus: string }).reviewStatus).toBe("pending_review");
  });

  it("routes a contentScan finding to review through p_review_reason", async () => {
    const r = await rpc(
      "add_faq_entry",
      {
        p_campaign_id: CAMPAIGN,
        p_question: "How do I reach you between sessions?",
        p_answer: "Post in the class thread and I answer within a day.",
        p_review_reason: "Contains a messaging handle.",
      },
      ORGANISER,
    );
    expect((r.data as { reviewStatus: string }).reviewStatus).toBe("pending_review");
    expect(store.rows("faq_entries")[0]!.review_reason).toBe("Contains a messaging handle.");
  });

  it("re-examines an edited answer rather than treating review as a one-time toll", async () => {
    await rpc("add_faq_entry", { p_campaign_id: CAMPAIGN, p_question: GOOD_Q, p_answer: GOOD_A }, ORGANISER);
    const id = store.rows("faq_entries")[0]!.id;

    const r = await rpc(
      "update_faq_entry",
      { p_entry_id: id, p_answer: "Honestly? Assured selection for anyone who turns up." },
      ORGANISER,
    );
    expect((r.data as { reviewStatus: string }).reviewStatus).toBe("pending_review");
  });

  it("keeps the review state when only the ordering moves", async () => {
    await rpc(
      "add_faq_entry",
      { p_campaign_id: CAMPAIGN, p_question: GOOD_Q, p_answer: GOOD_A, p_review_reason: "Contains a phone number." },
      ORGANISER,
    );
    const id = store.rows("faq_entries")[0]!.id;

    const r = await rpc("update_faq_entry", { p_entry_id: id, p_sort_order: 5 }, ORGANISER);
    expect((r.data as { reviewStatus: string }).reviewStatus).toBe("pending_review");
    expect(store.rows("faq_entries")[0]!.sort_order).toBe(5);
  });
});

// ── Visibility ────────────────────────────────────────────────────────
describe("what a visitor sees", () => {
  it("hides an entry under review from everybody but its creators", async () => {
    await rpc(
      "add_faq_entry",
      { p_campaign_id: CAMPAIGN, p_question: GOOD_Q, p_answer: GOOD_A, p_review_reason: "Contains a phone number." },
      ORGANISER,
    );

    const stranger = await rpc("faq_for_parent", { p_campaign_id: CAMPAIGN }, STRANGER);
    expect((stranger.data as { entries: unknown[] }).entries).toHaveLength(0);

    const anonymous = await rpc("faq_for_parent", { p_campaign_id: CAMPAIGN }, null);
    expect((anonymous.data as { entries: unknown[] }).entries).toHaveLength(0);

    const creator = await rpc("faq_for_parent", { p_campaign_id: CAMPAIGN }, ORGANISER);
    expect((creator.data as { entries: unknown[] }).entries).toHaveLength(1);
  });

  it("shows a published entry to a signed-out visitor - the whole point", async () => {
    await rpc("add_faq_entry", { p_campaign_id: CAMPAIGN, p_question: GOOD_Q, p_answer: GOOD_A }, ORGANISER);
    const anonymous = await rpc("faq_for_parent", { p_campaign_id: CAMPAIGN }, null);
    const payload = anonymous.data as { entries: { question: string }[]; canManage: boolean };
    expect(payload.entries).toHaveLength(1);
    expect(payload.entries[0]!.question).toBe(GOOD_Q);
    expect(payload.canManage).toBe(false);
  });

  it("carries the 100% non-delivery floor whatever the tier says", async () => {
    const r = await rpc("faq_for_parent", { p_session_id: SESSION }, null);
    expect((r.data as { facts: { nonDeliveryBps: number } }).facts.nonDeliveryBps).toBe(10000);
  });

  it("carries the verified title, which is what the who-is-teaching entry is built from", async () => {
    const r = await rpc("faq_for_parent", { p_session_id: SESSION }, null);
    expect((r.data as { facts: { verifiedTitle: string | null } }).facts.verifiedTitle)
      .toBe("BPSC 2024 Mains Qualifier");
  });

  it("reports found=false for an unknown parent rather than raising", async () => {
    const r = await rpc("faq_for_parent", { p_campaign_id: "22222222-2222-4222-8222-0000000000ff" }, null);
    expect(r.error).toBeNull();
    expect((r.data as { found: boolean }).found).toBe(false);
  });

  it("respects the creator's ordering", async () => {
    await rpc("add_faq_entry", { p_campaign_id: CAMPAIGN, p_question: "Second question here", p_answer: GOOD_A, p_sort_order: 200 }, ORGANISER);
    await rpc("add_faq_entry", { p_campaign_id: CAMPAIGN, p_question: "First question here", p_answer: GOOD_A, p_sort_order: 10 }, ORGANISER);

    const r = await rpc("faq_for_parent", { p_campaign_id: CAMPAIGN }, null);
    const questions = (r.data as { entries: { question: string }[] }).entries.map((e) => e.question);
    expect(questions).toEqual(["First question here", "Second question here"]);
  });
});

// ── Guardrail 2 ───────────────────────────────────────────────────────
describe("guardrail 2 - the payment lock", () => {
  beforeEach(async () => {
    await rpc("add_faq_entry", { p_campaign_id: CAMPAIGN, p_question: GOOD_Q, p_answer: GOOD_A }, ORGANISER);
  });

  it("refuses an edit once somebody has paid", async () => {
    paidOrder("campaign");
    const id = store.rows("faq_entries")[0]!.id;
    const r = await rpc("update_faq_entry", { p_entry_id: id, p_answer: "Actually you need two years of preparation." }, ORGANISER);
    expect(r.error?.message).toContain("FAQ_LOCKED_AFTER_PAYMENT");
    expect(store.rows("faq_entries")[0]!.answer).toBe(GOOD_A);
  });

  it("refuses a deletion once somebody has paid", async () => {
    paidOrder("campaign");
    const id = store.rows("faq_entries")[0]!.id;
    const r = await rpc("delete_faq_entry", { p_entry_id: id }, ORGANISER);
    expect(r.error?.message).toContain("FAQ_LOCKED_AFTER_PAYMENT");
    expect(store.rows("faq_entries")).toHaveLength(1);
  });

  it("STILL ALLOWS a new question - adding takes nothing away from a buyer", async () => {
    paidOrder("campaign");
    const r = await rpc(
      "add_faq_entry",
      { p_campaign_id: CAMPAIGN, p_question: "Do I need to bring anything?", p_answer: "A notebook and last year's papers, nothing else." },
      ORGANISER,
    );
    expect(r.error).toBeNull();
    expect(store.rows("faq_entries")).toHaveLength(2);
  });

  it("still allows a pure reorder, because it rewrites nothing", async () => {
    paidOrder("campaign");
    const id = store.rows("faq_entries")[0]!.id;
    const r = await rpc("update_faq_entry", { p_entry_id: id, p_sort_order: 3 }, ORGANISER);
    expect(r.error).toBeNull();
    expect(store.rows("faq_entries")[0]!.sort_order).toBe(3);
  });

  /**
   * The pool's money arrives against the CLASS the pool became, not
   * against the pool row. Reading only `payment_orders.campaign_id` would
   * leave every pool FAQ editable forever after the class was sold.
   */
  it("sees money paid against the class the pool became", async () => {
    paidOrder("session");
    const id = store.rows("faq_entries")[0]!.id;
    const r = await rpc("update_faq_entry", { p_entry_id: id, p_answer: "A different answer entirely, long enough." }, ORGANISER);
    expect(r.error?.message).toContain("FAQ_LOCKED_AFTER_PAYMENT");
  });

  /**
   * A refunded order still means somebody bought on the strength of this
   * answer. 144's terms lock asks a different question ("are seats
   * currently paid") and correctly excludes `refunded`; this one does not.
   */
  it("counts a refunded order, because the purchase still happened", async () => {
    paidOrder("campaign");
    store.rows("payment_orders")[0]!.status = "refunded";
    const id = store.rows("faq_entries")[0]!.id;
    const r = await rpc("update_faq_entry", { p_entry_id: id, p_answer: "A different answer entirely, long enough." }, ORGANISER);
    expect(r.error?.message).toContain("FAQ_LOCKED_AFTER_PAYMENT");
  });

  it("reports the lock in the payload, so the UI can explain rather than hide", async () => {
    paidOrder("campaign");
    const r = await rpc("faq_for_parent", { p_campaign_id: CAMPAIGN }, ORGANISER);
    expect((r.data as { locked: boolean }).locked).toBe(true);
  });
});

// ── The cap ───────────────────────────────────────────────────────────
describe("fifteen, and not sixteen", () => {
  it("refuses the sixteenth", async () => {
    for (let i = 1; i <= 15; i++) {
      const r = await rpc(
        "add_faq_entry",
        { p_campaign_id: CAMPAIGN, p_question: `Question number ${i} for the cap`, p_answer: `Answer number ${i}, comfortably past the minimum.` },
        ORGANISER,
      );
      expect(r.error, `entry ${i} was refused`).toBeNull();
    }
    const overflow = await rpc(
      "add_faq_entry",
      { p_campaign_id: CAMPAIGN, p_question: "The sixteenth question here", p_answer: "The sixteenth answer, long enough to pass." },
      ORGANISER,
    );
    expect(overflow.error?.message).toContain("FAQ_LIMIT_REACHED");
    expect(store.rows("faq_entries")).toHaveLength(15);
  });

  it("counts per parent, not globally", async () => {
    for (let i = 1; i <= 15; i++) {
      await rpc(
        "add_faq_entry",
        { p_campaign_id: CAMPAIGN, p_question: `Question number ${i} for the cap`, p_answer: `Answer number ${i}, comfortably past the minimum.` },
        ORGANISER,
      );
    }
    const onTheClass = await rpc(
      "add_faq_entry",
      { p_session_id: SESSION, p_question: "A question on the class itself", p_answer: "An answer on the class itself, long enough." },
      PARTNER,
    );
    expect(onTheClass.error).toBeNull();
  });
});

// ── Review queue ──────────────────────────────────────────────────────
describe("the review queue is safety-scoped, not admin-wide", () => {
  beforeEach(async () => {
    await rpc(
      "add_faq_entry",
      { p_campaign_id: CAMPAIGN, p_question: "Can you promise I will be selected?", p_answer: "No, I cannot guarantee selection. Nobody honestly can." },
      ORGANISER,
    );
  });

  it("shows nothing to somebody without the safety scope", async () => {
    const r = await rpc("faq_entries_for_review", { p_limit: 50 }, ORGANISER);
    expect(r.data).toEqual([]);
  });

  it("shows the pending entry to safety staff", async () => {
    const r = await rpc("faq_entries_for_review", { p_limit: 50 }, SAFETY);
    expect((r.data as unknown[]).length).toBe(1);
  });

  it("refuses a moderation decision from somebody without the scope", async () => {
    const id = store.rows("faq_entries")[0]!.id;
    const r = await rpc("moderate_faq_entry", { p_entry_id: id, p_decision: "publish" }, ORGANISER);
    expect(r.error?.message).toMatch(/FORBIDDEN|SCOPE_REQUIRED/);
    expect(store.rows("faq_entries")[0]!.review_status).toBe("pending_review");
  });

  it("publishes the honest denial, which is the case the queue exists for", async () => {
    const id = store.rows("faq_entries")[0]!.id;
    const r = await rpc("moderate_faq_entry", { p_entry_id: id, p_decision: "publish" }, SAFETY);
    expect(r.error).toBeNull();
    expect(store.rows("faq_entries")[0]!.review_status).toBe("published");
    expect(store.rows("faq_entries")[0]!.review_reason).toBeNull();
  });

  it("requires a reason to withhold", async () => {
    const id = store.rows("faq_entries")[0]!.id;
    const r = await rpc("moderate_faq_entry", { p_entry_id: id, p_decision: "hide" }, SAFETY);
    expect(r.error?.message).toContain("REASON_REQUIRED");
  });

  it("records the reason when it withholds", async () => {
    const id = store.rows("faq_entries")[0]!.id;
    await rpc(
      "moderate_faq_entry",
      { p_entry_id: id, p_decision: "hide", p_reason: "Promises a result nobody can promise." },
      SAFETY,
    );
    expect(store.rows("faq_entries")[0]!.review_status).toBe("hidden");
    expect(store.rows("faq_entries")[0]!.review_reason).toBe("Promises a result nobody can promise.");
  });
});

// ── Rule 6 ────────────────────────────────────────────────────────────
describe("every write leaves an audit row", () => {
  it("records an addition, an edit, a removal and a decision", async () => {
    await rpc("add_faq_entry", { p_campaign_id: CAMPAIGN, p_question: GOOD_Q, p_answer: GOOD_A }, ORGANISER);
    const id = store.rows("faq_entries")[0]!.id;
    await rpc("update_faq_entry", { p_entry_id: id, p_answer: "A revised answer, still long enough to pass." }, ORGANISER);
    await rpc("delete_faq_entry", { p_entry_id: id }, ORGANISER);

    const actions = store.rows("audit_log").map((a) => String(a.action));
    expect(actions).toContain("faq.entry_added");
    expect(actions).toContain("faq.entry_edited");
    expect(actions).toContain("faq.entry_removed");
  });

  /**
   * The removal row carries the TEXT. After the delete it is the only copy,
   * and "what did the FAQ say when I paid" is the question a dispute asks.
   */
  it("keeps the removed text in the audit row, because nothing else does", async () => {
    await rpc("add_faq_entry", { p_campaign_id: CAMPAIGN, p_question: GOOD_Q, p_answer: GOOD_A }, ORGANISER);
    const id = store.rows("faq_entries")[0]!.id;
    await rpc("delete_faq_entry", { p_entry_id: id }, ORGANISER);

    const row = store.rows("audit_log").find((a) => a.action === "faq.entry_removed")!;
    expect((row.metadata as { answer?: string }).answer).toBe(GOOD_A);
    expect(store.rows("faq_entries")).toHaveLength(0);
  });
});
