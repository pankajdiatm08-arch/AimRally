import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PaymentOrder } from "@/lib/db";
import type { NotifyParams } from "@/lib/notifications/types";
import { renderTemplate } from "@/lib/notifications/templates";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A LEARNER WHO HAS JUST PAID IS NEVER TOLD TO PAY
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  REGRESSION TEST. On `payment.captured` the webhook notified
 *      `{ sessionTitle: "your session", free: false, pricePaise }` — no
 *      `paid` — so the payer received:
 *
 *          Action needed · Your class will run
 *          "your session" is confirmed for its deadline with your mentor.
 *          Complete payment of Rs 999.00 to confirm your seat.
 *
 *      These drive the REAL `handleWebhook` with the data layer, gateway,
 *      notifier and flags stubbed, then render what it sent through the REAL
 *      template. That is where the defect lived: neither half was wrong alone.
 *
 *  ⚠️  WHAT THIS DOES NOT PROVE. The stubs enforce no RLS and no CHECK
 *      constraint, and the "seated nobody" case is asserted from the read the
 *      service makes, not from `record_payment_event` (188) itself.
 */

type Read = "found" | "missing" | "fails";

let seatHeld: boolean | "fails" = true;
let sessionRead: Read = "found";
let partnerRead: Read = "found";
let noSessionsRepo = false;
let notifyFails = false;
let sent: NotifyParams[] = [];
let tracked = 0;

const SESSION = {
  id: "11111111-1111-4111-8111-0000000000c1",
  title: "BPSC Mains answer structure",
  scheduledAt: "2026-10-12T09:30:00.000Z",
  timezone: "Asia/Kolkata",
  mentorId: "00000000-0000-4000-8000-0000000000a1",
};

const BASE_ORDER: PaymentOrder = {
  id: "22222222-2222-4222-8222-0000000000c1",
  sessionId: SESSION.id,
  campaignId: null,
  learnerId: "00000000-0000-4000-8000-0000000000b1",
  payerUserId: "00000000-0000-4000-8000-0000000000b1",
  mentorId: SESSION.mentorId,
  gatewayOrderId: "order_capturednotice",
  gatewayPaymentId: "pay_capturednotice",
  gateway: "mock",
  amountPaise: 99_900,
  platformFeePaise: 0,
  mentorAmountPaise: 99_900,
  status: "paid_held",
  refundedPaise: 0,
  paidAt: "2026-10-03T10:00:00.000Z",
  releasedAt: null,
  createdAt: "2026-10-03T09:59:00.000Z",
};
let order: PaymentOrder = BASE_ORDER;

const failing = (what: string) => async () => {
  throw new Error(`${what}: read failed`);
};

/** Only what `handleWebhook` touches. Anything else it reached would throw. */
function fakeServiceStore() {
  return {
    payments: {
      recordEvent: async () => ({ duplicate: false, movedMoney: true, orderId: order.id }),
      order: async () => order,
      issueInvoice: async () => ({ invoiceId: "", created: false }),
      orderBeneficiaries: async () => [order.learnerId],
    },
    sessions: noSessionsRepo
      ? undefined
      : {
          isParticipant: seatHeld === "fails" ? failing("isParticipant") : async () => seatHeld,
          get: sessionRead === "fails"
            ? failing("sessions.get")
            : async () => (sessionRead === "found" ? SESSION : null),
        },
    identity: {
      getProfile: partnerRead === "fails"
        ? failing("getProfile")
        : async () => ({ fullName: partnerRead === "found" ? "Sanjay" : null }),
    },
  };
}

vi.mock("@/lib/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db")>();
  return { ...actual, store: () => ({}), serviceStore: () => fakeServiceStore() };
});

vi.mock("@/lib/config/flags", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/config/flags")>();
  // Invoicing off, so the capture path goes straight to the notice.
  return { ...actual, isEnabled: async () => false };
});

vi.mock("@/lib/notifications/service", () => ({
  DRY_RUN: true,
  notify: async (params: NotifyParams) => {
    if (notifyFails && params.eventType === "session_confirmed") {
      throw new Error("notification_log unavailable");
    }
    sent.push(params);
    return { outcome: "dry_run" as const };
  },
  notifyAll: async () => [],
}));

vi.mock("@/lib/analytics/events", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/analytics/events")>();
  return { ...actual, track: async () => { tracked += 1; } };
});

vi.mock("./index", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./index")>();
  return {
    ...actual,
    payments: () => ({
      dryRun: true,
      verifyWebhook: () => ({
        valid: true,
        externalEventId: "payment.captured:pay_capturednotice",
        eventType: "payment.captured",
        gatewayOrderId: order.gatewayOrderId,
        amountPaise: order.amountPaise,
      }),
    }),
  };
});

const { handleWebhook } = await import("./service");

const capture = () => handleWebhook(JSON.stringify({ event: "payment.captured" }), "signature");

function confirmedNotice(): NotifyParams {
  const notices = sent.filter((n) => n.eventType === "session_confirmed");
  expect(notices).toHaveLength(1);
  const [notice] = notices;
  if (!notice) throw new Error("no session_confirmed notice was sent");
  return notice;
}

/** What the bare notice is: only the facts the signed webhook establishes. */
const BARE = { free: false, captured: true, pricePaise: 99_900 };

beforeEach(() => {
  seatHeld = true;
  sessionRead = "found";
  partnerRead = "found";
  noSessionsRepo = false;
  notifyFails = false;
  sent = [];
  tracked = 0;
  order = BASE_ORDER;
});

describe("the capture webhook's session_confirmed notice", () => {
  it("sends paid: true, with the real title, date and partner, when the seat is read back as held", async () => {
    await expect(capture()).resolves.toEqual({ ok: true, duplicate: false, movedMoney: true });

    const notice = confirmedNotice();
    expect(notice.userId).toBe(BASE_ORDER.learnerId);
    expect(notice.entityId).toBe(SESSION.id);
    expect(notice.payload).toEqual({
      ...BARE,
      paid: true,
      sessionTitle: SESSION.title,
      scheduledAt: SESSION.scheduledAt,
      timezone: SESSION.timezone,
      mentorName: "Sanjay",
    });

    const m = renderTemplate("session_confirmed", notice.payload ?? {});
    expect(m.tone).toBe("positive");
    expect(m.subject).toBe("Your seat is confirmed");
    expect(m.body).toMatch(/^"BPSC Mains answer structure" is confirmed for .+ IST with Sanjay\. Your seat is paid for and held\.$/);
    expect(m.body).not.toMatch(/Complete payment|your session|its deadline/);
  });

  it("does NOT claim a held seat when none is read back (188's late capture) — and still asks for nothing", async () => {
    seatHeld = false;
    await capture();

    const notice = confirmedNotice();
    expect(notice.payload).not.toHaveProperty("paid");
    expect(notice.payload).toMatchObject({ ...BARE, sessionTitle: SESSION.title });

    const m = renderTemplate("session_confirmed", notice.payload ?? {});
    expect(m.tone).toBe("neutral");
    expect(m.subject).toBe("Payment received");
    expect(m.body).toContain("Please do not pay again");
    expect(m.body).not.toMatch(/Complete payment|paid for and held/);
  });

  it("sends the bare notice when every read fails, and the webhook still answers ok", async () => {
    seatHeld = "fails";
    sessionRead = "fails";
    partnerRead = "fails";

    await expect(capture()).resolves.toEqual({ ok: true, duplicate: false, movedMoney: true });
    expect(confirmedNotice().payload).toEqual(BARE);
    expect(renderTemplate("session_confirmed", BARE).body).toBe(
      "We have received the payment for your seat. Please do not pay again — the class page shows whether your seat is held."
    );
  });

  it("survives a synchronous throw inside the enrichment, not just a rejected read", async () => {
    noSessionsRepo = true;
    await expect(capture()).resolves.toMatchObject({ ok: true });
    expect(confirmedNotice().payload).toEqual(BARE);
  });

  it("keeps the seat and the title when only the partner lookup fails", async () => {
    partnerRead = "fails";
    await capture();

    const notice = confirmedNotice();
    expect(notice.payload).toMatchObject({ paid: true, sessionTitle: SESSION.title });
    expect(notice.payload).not.toHaveProperty("mentorName");
    expect(renderTemplate("session_confirmed", notice.payload ?? {}).body).not.toContain(" with ");
  });

  it("an order with no session is described only by what is certain, against the order id", async () => {
    order = { ...BASE_ORDER, sessionId: null };
    await capture();

    const notice = confirmedNotice();
    expect(notice.entityId).toBe(BASE_ORDER.id);
    expect(notice.payload).toEqual(BARE);
  });

  it("a notice that cannot be written does not fail the webhook, and the rest of the capture still runs", async () => {
    notifyFails = true;
    await expect(capture()).resolves.toEqual({ ok: true, duplicate: false, movedMoney: true });
    // The funnel event after the notice still fired.
    expect(tracked).toBe(1);
  });
});
