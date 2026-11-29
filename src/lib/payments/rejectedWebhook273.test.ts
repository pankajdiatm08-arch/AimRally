import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 273. An unsigned webhook is still refused FORBIDDEN, and now leaves one
 * durable forensic row through `recordRejectedEvent` — never through the money
 * door (`recordEvent`). Failing to write that row must not change the answer.
 * Drives the REAL `handleWebhook` with the data layer and gateway stubbed.
 */

let rejected: { eventType: string; externalEventId: string; reason: string }[] = [];
let recordFails = false;
let moneyDoorCalls = 0;

vi.mock("@/lib/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db")>();
  return {
    ...actual,
    store: () => ({}),
    serviceStore: () => ({
      payments: {
        recordEvent: async () => { moneyDoorCalls += 1; return { duplicate: false, movedMoney: true }; },
        recordRejectedEvent: async (input: { eventType: string; externalEventId: string; reason: string }) => {
          if (recordFails) throw new Error("payment_events unavailable");
          rejected.push(input);
          return { recorded: true };
        },
      },
    }),
  };
});

vi.mock("./index", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./index")>();
  return {
    ...actual,
    payments: () => ({
      dryRun: true,
      verifyWebhook: () => ({
        valid: false,
        externalEventId: "evt_273unsigned",
        eventType: "payment.captured",
        reason: "signature invalid",
      }),
    }),
  };
});

const { handleWebhook } = await import("./service");
const post = () => handleWebhook(JSON.stringify({ event: "payment.captured" }), "forged");

beforeEach(() => {
  rejected = [];
  recordFails = false;
  moneyDoorCalls = 0;
});

describe("273 — an unsigned webhook", () => {
  it("is refused FORBIDDEN, records one forensic row, and never reaches the money door", async () => {
    await expect(post()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(rejected).toEqual([
      { eventType: "payment.captured", externalEventId: "evt_273unsigned", reason: "signature invalid" },
    ]);
    expect(moneyDoorCalls).toBe(0);
  });

  it("is still refused FORBIDDEN when the forensic row cannot be written", async () => {
    recordFails = true;
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(post()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(moneyDoorCalls).toBe(0);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});
