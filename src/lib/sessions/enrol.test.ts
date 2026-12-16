/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A CLASS MUST NOT STOP TAKING LEARNERS THE MOMENT IT SUCCEEDS
 * ═══════════════════════════════════════════════════════════════════════
 *  `enrol()` accepted only `status === "scheduled"`. `confirmed` is the
 *  state a session reaches when its learner FLOOR IS MET — still in the
 *  future, usually with most seats free.
 *
 *  So a pool that reached its floor could never grow past it, which is the
 *  opposite of what pooling is for. And the inconsistency was expensive in
 *  a specific way: `createPaymentOrder`, `joinWaitlist` and the 019 RPC all
 *  treat (scheduled, confirmed) as one pair, so you could PAY for a
 *  confirmed session but not take a free seat in one.
 *
 *  Found by booking a seat on the demo data: SESSION_CLOSED on a class four
 *  days away with eight of ten seats free.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MockStore, type Row } from "../db/mock/store";

const MENTOR = "00000000-0000-0000-0000-0000000000m1";
const LEARNER = "00000000-0000-0000-0000-0000000000l1";
const SESSION = "11111111-1111-4111-8111-0000000000e1";

const HOUR = 3600_000;
const inHours = (h: number) => new Date(Date.now() + h * HOUR).toISOString();

let store: MockStore;

vi.mock("@/lib/db", async () => {
  const actual = await vi.importActual<typeof import("@/lib/db")>("@/lib/db");
  return { ...actual, store: () => facade() };
});

/** Only the slice of the repository surface `enrol()` actually touches. */
function facade() {
  const row = () => store.rows("sessions").find((s) => s.id === SESSION);
  const seats = () => store.rows("session_participants")
    .filter((p) => p.session_id === SESSION && p.seat_status !== "released");

  const summary = () => {
    const s = row();
    if (!s) return null;
    return {
      id: String(s.id),
      status: String(s.status),
      mentorId: String(s.mentor_id),
      scheduledAt: String(s.scheduled_at),
      free: Number(s.price_paise ?? 0) === 0,
      seatsLeft: Number(s.capacity ?? 0) - seats().length,
    };
  };

  return {
    sessions: {
      summary: async () => summary(),
      enrol: async (sessionId: string, userId: string, free: boolean) => {
        store.rows("session_participants").push({
          session_id: sessionId, user_id: userId,
          seat_status: free ? "confirmed" : "reserved", attended: null,
        } satisfies Row);
      },
    },
    notifications: { dismissSessionReminders: async () => undefined },
  };
}

function seed(status: string, opts: { capacity?: number; hours?: number; price?: number } = {}) {
  store = new MockStore();
  store.rows("sessions").push({
    id: SESSION, mentor_id: MENTOR, title: "Seat booking", status,
    vertical_key: "bpsc", price_paise: opts.price ?? 0,
    scheduled_at: inHours(opts.hours ?? 96),
    capacity: opts.capacity ?? 10, timezone: "Asia/Kolkata",
  } satisfies Row);
}

const { enrol } = await import("./service");

/**
 * ⚠️  ASSERT ON `.code`, NOT VIA `toThrow(/CODE/)`.
 *
 *     `toThrow(regex)` tests the MESSAGE. `DataError` carries the code
 *     separately, and two of these throws pass a custom message — so
 *     `toThrow(/SESSION_CLOSED/)` passed for the bare throw and failed for
 *     `new DataError("SESSION_CLOSED", "This session has already
 *     started.")`, which is the same rejection. Reading the code means the
 *     test says what it means regardless of wording.
 */
async function codeOf(run: Promise<unknown>): Promise<string> {
  try {
    await run;
    return "(did not throw)";
  } catch (e) {
    return typeof e === "object" && e !== null && "code" in e
      ? String((e as { code: unknown }).code)
      : `(no code: ${String(e)})`;
  }
}

beforeEach(() => seed("scheduled"));

describe("taking a seat", () => {
  it("works on a scheduled class", async () => {
    const s = await enrol(SESSION, LEARNER);
    expect(s.seatsLeft).toBe(9);
  });

  /** The bug. Everything else in the codebase pairs the two states. */
  it("works on a CONFIRMED class — reaching the floor is not a closed door", async () => {
    seed("confirmed");
    const s = await enrol(SESSION, LEARNER);
    expect(s.seatsLeft).toBe(9);
  });

  it("still refuses a class that has already started", async () => {
    seed("confirmed", { hours: -1 });
    expect(await codeOf(enrol(SESSION, LEARNER))).toBe("SESSION_CLOSED");
  });

  it("still refuses a full class", async () => {
    seed("confirmed", { capacity: 1 });
    store.rows("session_participants").push({
      session_id: SESSION, user_id: "someone-else",
      seat_status: "confirmed", attended: null,
    } satisfies Row);
    expect(await codeOf(enrol(SESSION, LEARNER))).toBe("SESSION_FULL");
  });

  it("still refuses the states that really are closed", async () => {
    for (const status of ["completed", "cancelled", "mentor_no_show", "not_held", "live"]) {
      seed(status);
      expect(await codeOf(enrol(SESSION, LEARNER)), status).toBe("SESSION_CLOSED");
    }
  });

  it("still refuses the mentor taking a seat in their own class", async () => {
    seed("confirmed");
    expect(await codeOf(enrol(SESSION, MENTOR))).toBe("FORBIDDEN");
  });

  it("refuses a paid class before payment", async () => {
    seed("confirmed", { price: 99900 });
    expect(await codeOf(enrol(SESSION, LEARNER))).toBe("PAYMENT_REQUIRED");
    expect(store.rows("session_participants").some((p) => p.user_id === LEARNER)).toBe(false);
  });

  it("allows the payment service to attach a paid seat after verified capture", async () => {
    seed("confirmed", { price: 99900 });
    await enrol(SESSION, LEARNER, { allowPaidReservation: true });
    const seat = store.rows("session_participants").find((p) => p.user_id === LEARNER);
    expect(seat?.seat_status).toBe("reserved");
  });
});
