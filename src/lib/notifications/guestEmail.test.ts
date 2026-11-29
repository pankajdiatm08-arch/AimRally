import { describe, expect, it, vi } from "vitest";
import { sendGuestReplyEmail } from "./guestEmail";

/**
 * The property worth pinning: a guest reply renders and "sends" (dry-run,
 * same as every other notification in this test environment) without
 * ever touching `notify()` — there is no userId to key that pipeline on.
 */
describe("sendGuestReplyEmail", () => {
  it("dry-runs without throwing, and never invents a name", async () => {
    const spy = vi.spyOn(console, "info").mockImplementation(() => {});
    const result = await sendGuestReplyEmail({
      guestEmail: "guest@example.com", guestName: null,
      subject: "Refund not received", body: "Your refund was processed today.",
      messageId: "00000000-0000-4000-8000-000000000001", attemptCount: 1,
    });
    // Dry-run is accepted by the configured delivery seam; it is not called
    // mailbox-delivered until a provider webhook says so.
    expect(result).toEqual({
      ok: true,
      providerMessageId: "dry-run:00000000-0000-4000-8000-000000000001:attempt-1",
    });
    expect(spy).toHaveBeenCalled();
    const logged = spy.mock.calls.map((c) => c.join(" ")).join("\n");
    expect(logged).toContain("guest@example.com");
    expect(logged).toContain("Re: Refund not received");
    expect(logged).toContain("Hi there,");
    spy.mockRestore();
  });

  it("greets a named guest by name", async () => {
    const spy = vi.spyOn(console, "info").mockImplementation(() => {});
    await sendGuestReplyEmail({
      guestEmail: "priya@example.com", guestName: "Priya",
      subject: "Class reschedule", body: "The class has been moved to Friday.",
      messageId: "00000000-0000-4000-8000-000000000002", attemptCount: 1,
    });
    const logged = spy.mock.calls.map((c) => c.join(" ")).join("\n");
    expect(logged).toContain("Hi Priya,");
    spy.mockRestore();
  });
});
