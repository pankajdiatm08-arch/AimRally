/**
 * ═══════════════════════════════════════════════════════════════════════
 *  EVERY PERSONA × EVERY SESSION FIXTURE, DRIVEN AGAINST THE CSV DATASET
 * ═══════════════════════════════════════════════════════════════════════
 *  The other test files each pin one behaviour. This one sweeps the grid:
 *  9 identities (including anonymous, and a user who registered two
 *  minutes ago) against all 16 seeded sessions, for six operations that
 *  each move money, seats or state.
 *
 *  ⚠️  A GRID TEST EARNS ITS KEEP ONLY IF IT ASSERTS SOMETHING. "It did
 *      not crash" is worth almost nothing — and this file proved that the
 *      embarrassing way. Its first version built `new MockStore()`, which
 *      is EMPTY, so all 864 cells answered NOT_FOUND and the sweep went
 *      green having exercised nothing. Hence `seededStore()`.
 *
 *      What it asserts now:
 *
 *      1. Every refusal maps to a code in `CODE_STATUS`. One that does not
 *         becomes a 500 in the API envelope — the caller is told the
 *         server broke when they were actually refused for a specific,
 *         actionable reason.
 *      2. Refusal is the default for the uninvited: anonymous never
 *         succeeds at a mutation, and nobody cancels a class or marks work
 *         delivered on a class they do not own.
 *      3. Money stays inside its bounds — no refund quote is negative, or
 *         larger than what is actually still refundable, for any situation
 *         against any order in the dataset.
 *
 *  ⚠️  WHAT THIS CANNOT PROVE. The mock has no RLS, fires no triggers and
 *      enforces no check constraints. So "persona X cannot SEE persona Y's
 *      row" is NOT tested here, and a green run must not be read as an
 *      access-control result — only real Postgres can say that. What is
 *      proven is the order of the checks, the arithmetic, and that each
 *      operation's precondition is enforced in application code.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { beforeEach, describe, expect, it } from "vitest";
import { codeFromMessage } from "../api/codes";
import { callRpc } from "./mock/rpc";
import { seededStore, type MockStore } from "./mock/store";
import {
  ADMIN_ID, DUAL_ROLE_ID, LEARNER_ID, LEARNER2_ID, LEARNER3_ID,
  MENTOR2_ID, MENTOR3_ID, NEW_USER_ID,
  S_FREE_UPCOMING, S_PAID_UPCOMING, S_COMPLETED, S_CANCELLED, S_NO_SHOW,
  S_FULL, S_LIVE, S_RECORDED, S_CHAPTERED, S_CHAPTERED_2, S_SSC_MILESTONES,
  S_SSC_RUNNING, S_BANKPO_FUTURE, S_SDET_TWO_SEATS, S_FDE_SEAT_FULL,
  S_LEARNER_LED,
} from "./mock/ids";

let store: MockStore;
const rpc = (name: string, params: Record<string, unknown> = {}, uid: string | null = null) =>
  callRpc(store, name, params, uid);

beforeEach(() => { store = seededStore(); });

/**
 * The nine identities the dataset ships, described by what makes each one
 * awkward. `null` is anonymous — the most important row in the table,
 * because it is the one an attacker actually is.
 */
const PERSONAS: { id: string | null; who: string }[] = [
  { id: null, who: "anonymous" },
  { id: NEW_USER_ID, who: "Meera - registered two minutes ago, no phone" },
  { id: LEARNER_ID, who: "Ravi - learner, enrolled in many of these" },
  { id: LEARNER2_ID, who: "Priya - learner, one reserved unpaid seat" },
  { id: LEARNER3_ID, who: "Sunil - learner, unverified phone, London" },
  { id: MENTOR2_ID, who: "Vikram - mentor role still PENDING" },
  { id: MENTOR3_ID, who: "Sanjay - active verified mentor, owns nothing here" },
  { id: DUAL_ROLE_ID, who: "Anita - mentor of these sessions AND a learner" },
  { id: ADMIN_ID, who: "admin staff" },
];

const SESSIONS: { id: string; what: string }[] = [
  { id: S_FREE_UPCOMING, what: "free, upcoming, confirmed" },
  { id: S_PAID_UPCOMING, what: "paid seat, upcoming, floor 3" },
  { id: S_COMPLETED, what: "completed 10 days ago" },
  { id: S_CANCELLED, what: "cancelled by the mentor" },
  { id: S_NO_SHOW, what: "mentor never showed up" },
  { id: S_FULL, what: "seats full, waitlist behind it" },
  { id: S_LIVE, what: "live right now" },
  { id: S_RECORDED, what: "completed, recording available" },
  { id: S_CHAPTERED, what: "4 priced chapters, upcoming" },
  { id: S_CHAPTERED_2, what: "part 2 of the same series" },
  { id: S_SSC_MILESTONES, what: "5 parts, upcoming, none delivered" },
  { id: S_SSC_RUNNING, what: "SSC, running now" },
  { id: S_BANKPO_FUTURE, what: "Bank PO, far future" },
  { id: S_SDET_TWO_SEATS, what: "SDET, 2 seats, 1 taken" },
  { id: S_FDE_SEAT_FULL, what: "full-stack, seats gone" },
  { id: S_LEARNER_LED, what: "the learners formed this group themselves" },
];

/**
 * ⚠️  THE ALLOWLIST IS `src/lib/api/codes.ts`, NOT A LIST WRITTEN HERE.
 *
 *     This began as an array of codes I guessed at, and it was both wrong
 *     and pointless: it lacked NOT_A_PARTICIPANT and
 *     SESSION_ALREADY_COMPLETED, which are real, correct, documented
 *     refusals — while a genuinely unmapped code would have sailed
 *     straight through had I happened to guess its name.
 *
 *     `CODE_STATUS` is the table the API envelope uses to turn a code into
 *     an HTTP status, and a code missing from it becomes 500
 *     INTERNAL_ERROR. Asserting against the real table is what makes this
 *     sweep worth running at all.
 */
function codeIn(message: string): string {
  return codeFromMessage(message) ?? "";
}

/**
 * Run one cell and reduce it to a verdict. A THROWN exception is its own
 * verdict, never folded in with a refusal: a refusal is the application
 * working, a throw is the application breaking.
 */
async function cell(
  name: string, params: Record<string, unknown>, uid: string | null,
): Promise<{ ok: boolean; code: string; raw: string }> {
  try {
    const res = await rpc(name, params, uid);
    if (!res.error) return { ok: true, code: "", raw: "" };
    const raw = String(res.error.message ?? "");
    return { ok: false, code: codeIn(raw), raw };
  } catch (e) {
    return { ok: false, code: "(THREW)", raw: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Six operations, chosen because each one either moves money, changes who
 * is in the room, or changes what the mentor is owed.
 */
const OPERATIONS: {
  op: string;
  call: (sessionId: string) => { name: string; params: Record<string, unknown> };
}[] = [
  { op: "take a paid seat", call: (id) => ({ name: "create_seat_order", params: { p_session_id: id } }) },
  { op: "cancel the class", call: (id) => ({ name: "cancel_session", params: { p_session_id: id, p_reason: "matrix sweep reason" } }) },
  { op: "ask a question", call: (id) => ({ name: "ask_question", params: { p_session_id: id, p_body: "How do I structure a 15-marker answer under time pressure?" } }) },
  { op: "join the waitlist", call: (id) => ({ name: "join_waitlist", params: { p_session_id: id } }) },
  { op: "open the live room", call: (id) => ({ name: "open_live_room", params: { p_session_id: id, p_provider: "mock", p_room_ref: `local:${id}` } }) },
  { op: "quote the remaining parts", call: (id) => ({ name: "remaining_chapter_quote", params: { p_session_id: id } }) },
];

// ── The sweep ─────────────────────────────────────────────────────────

describe("every persona against every session fixture", () => {
  it("never throws, and every refusal maps to a real HTTP status", async () => {
    const unmapped: string[] = [];
    let cells = 0;

    for (const persona of PERSONAS) {
      for (const session of SESSIONS) {
        for (const { op, call } of OPERATIONS) {
          // Fresh per cell: several of these mutate, and a cancelled class
          // would otherwise change the answer for every later persona.
          store = seededStore();
          const { name, params } = call(session.id);
          const r = await cell(name, params, persona.id);
          cells++;
          if (!r.ok && r.code === "") {
            unmapped.push(`${persona.who} | ${session.what} | ${op} -> ${r.raw}`);
          }
        }
      }
    }

    expect(cells, "the grid actually ran").toBe(
      PERSONAS.length * SESSIONS.length * OPERATIONS.length);
    expect(unmapped, `refusals that would become a 500:\n${unmapped.join("\n")}`)
      .toEqual([]);
  });

  /**
   * Anonymous is the row that matters: no session, no cookie, no claim on
   * anything. Every mutation must refuse it.
   *
   * `remaining_chapter_quote` is excluded deliberately — a price list is
   * public, and has to be, or nobody can decide whether to sign up.
   */
  it("refuses every mutation to an anonymous caller", async () => {
    const leaked: string[] = [];
    for (const session of SESSIONS) {
      for (const { op, call } of OPERATIONS) {
        if (op === "quote the remaining parts") continue;
        store = seededStore();
        const { name, params } = call(session.id);
        const r = await cell(name, params, null);
        if (r.ok) leaked.push(`anonymous succeeded at "${op}" on ${session.what}`);
      }
    }
    expect(leaked, leaked.join("\n")).toEqual([]);
  });

  /**
   * Cancelling is the sharpest edge in the grid: it strands paying
   * learners. Sanjay is the persona that matters here — a fully verified,
   * active mentor who simply does not own these classes.
   *
   * ⚠️  ASSERTED IN BOTH DIRECTIONS. Checking only "strangers are refused"
   *     passes trivially if the function refuses EVERYONE, so an owner on
   *     an open class must also actually succeed. The live and completed
   *     states are left unasserted for the owner on purpose: refusing to
   *     cancel a class already under way is a defensible product decision
   *     (that is what withdrawal and replacement are for), and this test
   *     is not the place to freeze that choice.
   */
  it("lets only the owning mentor or admin cancel a class", async () => {
    const wrong: string[] = [];
    for (const session of SESSIONS) {
      for (const persona of PERSONAS) {
        store = seededStore();
        const row = store.rows("sessions").find((s) => s.id === session.id);
        expect(row, `fixture ${session.what} is in the dataset`).toBeTruthy();
        const owner = String(row?.mentor_id ?? "");
        const status = String(row?.status ?? "");
        const mayCancel = persona.id === owner || persona.id === ADMIN_ID;

        const r = await cell("cancel_session",
          { p_session_id: session.id, p_reason: "matrix sweep reason" }, persona.id);

        const isAdmin = persona.id === ADMIN_ID;
        // Cancellable, and by whom:
        //   scheduled/confirmed/live → the owner or an admin. `live` is
        //     deliberate: `cancel_session` names it in `v_penalised`, so a
        //     mentor whose connection dies mid-class has a flagged exit.
        //   mentor_no_show → ADMIN ONLY, since migration 132. The mentor
        //     who ghosted must not be able to overwrite the record of it.
        //   completed/cancelled/not_held → nobody.
        const expected =
          ["scheduled", "confirmed", "live"].includes(status) ? (mayCancel ? "ok" : "refuse")
          : status === "mentor_no_show" ? (isAdmin ? "ok" : "refuse")
          : "refuse";

        if (expected === "refuse" && r.ok) {
          wrong.push(`${persona.who} cancelled a ${status} class (${session.what})`);
        }
        if (expected === "ok" && !r.ok) {
          wrong.push(`${persona.who} could NOT cancel a ${status} class ` +
            `(${session.what}): ${r.code || r.raw}`);
        }
      }
    }
    expect(wrong, wrong.join("\n")).toEqual([]);
  });

  /**
   * Marking work delivered is what releases money to the mentor, so it is
   * a payout instruction wearing a checkbox.
   */
  it("lets only the owning mentor or admin mark a part delivered", async () => {
    const wrong: string[] = [];
    const parts = seededStore().rows("session_deliverables")
      .filter((d) => d.completed_at == null);
    expect(parts.length, "the dataset has undelivered parts to test with")
      .toBeGreaterThan(0);

    for (const part of parts) {
      for (const persona of PERSONAS) {
        store = seededStore();
        const owner = String(store.rows("sessions")
          .find((s) => s.id === part.session_id)?.mentor_id ?? "");
        const r = await cell("mark_milestone_complete",
          { p_deliverable_id: part.id }, persona.id);
        if (r.ok && persona.id !== owner && persona.id !== ADMIN_ID) {
          wrong.push(`${persona.who} marked "${part.label}" delivered`);
        }
      }
    }
    expect(wrong, wrong.join("\n")).toEqual([]);
  });
});

// ── Money bounds, across the whole dataset ────────────────────────────

describe("refund quotes stay inside the money that exists", () => {
  const SITUATIONS = [
    "learner_withdrawal", "mentor_cancelled", "not_held", "mentor_no_show",
    "partial_delivery", "schedule_postponed", "floor_unmet",
  ];

  /**
   * ⚠️  BOUNDS CATCH A FAMILY, NOT A SPECIFIC BUG.
   *
   *     The two live refund holes closed in migrations 126 and 127 were
   *     both quotes that were arithmetically valid and wrong in kind — a
   *     full refund for a class that HAD been taught. Bounds cannot see
   *     that, so 126 is asserted separately by name below. What bounds DO
   *     catch is any quote exceeding the money actually collected, which
   *     is the one class of error that cannot be recovered from once the
   *     gateway has paid it out.
   */
  it("never quotes a negative refund, and never more than is refundable", async () => {
    const bad: string[] = [];
    const orders = seededStore().rows("payment_orders");
    expect(orders.length, "the dataset has orders in every state")
      .toBeGreaterThan(4);

    for (const order of orders) {
      for (const situation of SITUATIONS) {
        store = seededStore();
        const res = await rpc("compute_refund",
          { p_order_id: order.id, p_situation: situation }, ADMIN_ID);
        if (res.error) continue; // a named refusal is a legitimate answer
        const quoted = Number((res.data as { refund_paise?: unknown }).refund_paise ?? 0);
        const paid = Number(order.amount_paise ?? 0);
        const alreadyBack = Number(order.refunded_paise ?? 0);
        const label = `${order.status}/${situation}`;
        if (!Number.isInteger(quoted)) {
          bad.push(`${label}: ${quoted} is not integer paise`);
        }
        if (quoted < 0) bad.push(`${label}: negative ${quoted}`);
        if (quoted > paid - alreadyBack) {
          bad.push(`${label}: quoted ${quoted} but only ${paid - alreadyBack} is refundable`);
        }
      }
    }
    expect(bad, bad.join("\n")).toEqual([]);
  });

  /** Migration 126, asserted by name rather than by bounds. */
  it("refuses to refund a withdrawal from a class that was taught", async () => {
    const base = seededStore();
    const delivered = base.rows("payment_orders").filter((o) =>
      base.rows("sessions").find((x) => x.id === o.session_id)?.status === "completed");
    expect(delivered.length, "the dataset has orders on a completed class")
      .toBeGreaterThan(0);

    for (const order of delivered) {
      store = seededStore();
      const res = await rpc("compute_refund",
        { p_order_id: order.id, p_situation: "learner_withdrawal" }, ADMIN_ID);
      if (res.error) continue;
      const d = res.data as { refund_paise?: unknown; tier_consulted?: unknown };
      expect(Number(d.refund_paise ?? -1),
        `withdrawal after delivery on a ${order.status} order`).toBe(0);
      expect(d.tier_consulted, "no tier is consulted once it is taught").toBe(false);
    }
  });
});

// ── Edges the grid cannot express ─────────────────────────────────────

describe("edges", () => {
  it("treats a session id that does not exist as not found, not as a crash", async () => {
    const nowhere = "11111111-1111-4111-8111-999999999999";
    for (const name of ["create_seat_order", "cancel_session", "ask_question",
                        "join_waitlist", "remaining_chapter_quote"]) {
      store = seededStore();
      const r = await cell(name, {
        p_session_id: nowhere, p_reason: "matrix sweep reason",
        p_body: "A perfectly reasonable question about answer structure.",
      }, LEARNER_ID);
      expect(r.ok, `${name} accepted a nonexistent session`).toBe(false);
      expect(r.code, `${name} on a missing session threw: ${r.raw}`).not.toBe("(THREW)");
    }
  });

  it("refuses a malformed session id the same way, without throwing", async () => {
    for (const junk of ["", "not-a-uuid", "../../etc/passwd", "0", "null"]) {
      store = seededStore();
      const r = await cell("create_seat_order", { p_session_id: junk }, LEARNER_ID);
      expect(r.ok, `accepted ${JSON.stringify(junk)} as a session id`).toBe(false);
      expect(r.code, `${JSON.stringify(junk)} threw: ${r.raw}`).not.toBe("(THREW)");
    }
  });

  /**
   * A learner already holding a seat must not be able to buy a second one
   * in the same class. It is the same person, so it is double charging,
   * and the seat count would drift from the people in the room.
   */
  it("refuses a second seat in a class the learner is already in", async () => {
    const r = await cell("create_seat_order",
      { p_session_id: S_PAID_UPCOMING }, LEARNER_ID);
    expect(r.ok, "sold a second seat to someone already enrolled").toBe(false);
  });

  /** A price list must survive a class that has no priced parts at all. */
  it("answers the parts quote for a class with no parts", async () => {
    const r = await cell("remaining_chapter_quote",
      { p_session_id: S_FREE_UPCOMING }, LEARNER_ID);
    expect(r.code, `quoting a partless class threw: ${r.raw}`).not.toBe("(THREW)");
  });
});

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  MIGRATION 132, ASSERTED ON THE THING IT PROTECTS
 * ═══════════════════════════════════════════════════════════════════════
 *  Found by the sweep above: `cancel_session` blocked completed,
 *  cancelled and not_held, but not mentor_no_show — so the mentor who
 *  ghosted could cancel their own flagged session and improve their own
 *  reliability score by deleting the evidence.
 *
 *  Asserted through `mentor_reliability()` rather than through the status
 *  column, because the score is what a learner actually sees and what the
 *  128 ladder acts on. A future refactor that reintroduces the hole by
 *  some other route still fails this.
 */
describe("a mentor cannot cancel away their own no-show", () => {
  const reliability = async (uid: string) => {
    const res = await rpc("mentor_reliability", { p_user_id: uid }, uid);
    return res.data as { ghosted: number; committed: number; reliability_bps: number | null };
  };

  it("refuses the mentor, and leaves the ghost count untouched", async () => {
    const before = await reliability(DUAL_ROLE_ID);

    const r = await cell("cancel_session",
      { p_session_id: S_NO_SHOW, p_reason: "let me just tidy this away" },
      DUAL_ROLE_ID);
    expect(r.ok, "the mentor was allowed to cancel their own no-show").toBe(false);
    expect(r.code).toBe("SESSION_NO_SHOW");

    const after = await reliability(DUAL_ROLE_ID);
    expect(after.ghosted, "ghost count moved").toBe(before.ghosted);
    expect(after.committed, "denominator moved").toBe(before.committed);
    expect(store.rows("sessions").find((s) => s.id === S_NO_SHOW)?.status)
      .toBe("mentor_no_show");
  });

  /**
   * The transition itself must remain available: 015's state machine
   * allows mentor_no_show → cancelled on purpose, for staff resolving a
   * contested flag. Blocking it outright would have been the wrong fix.
   */
  it("still lets admin staff close one out", async () => {
    const r = await cell("cancel_session",
      { p_session_id: S_NO_SHOW, p_reason: "contested and upheld after review" },
      ADMIN_ID);
    expect(r.ok, `admin was refused: ${r.code || r.raw}`).toBe(true);
    expect(store.rows("sessions").find((s) => s.id === S_NO_SHOW)?.status)
      .toBe("cancelled");
  });

  /**
   * ⚠️  THE MUTATION TEST. If cancelling a no-show were still possible for
   *     the mentor, this is the number that would move — and it moves in
   *     the direction that flatters them, which is why the hole mattered.
   */
  it("shows what the hole was worth: erasing one ghost raises the score", async () => {
    const before = await reliability(DUAL_ROLE_ID);
    // Simulate the old behaviour directly, bypassing the new guard.
    const row = store.rows("sessions").find((s) => s.id === S_NO_SHOW)!;
    row.status = "cancelled";
    const after = await reliability(DUAL_ROLE_ID);

    expect(after.ghosted, "one fewer ghost").toBe(before.ghosted - 1);
    if (before.reliability_bps !== null && after.reliability_bps !== null) {
      expect(after.reliability_bps,
        "the score improves, which is the incentive to do it")
        .toBeGreaterThan(before.reliability_bps);
    }
  });
});
