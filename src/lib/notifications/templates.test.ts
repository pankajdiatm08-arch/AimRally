import { describe, expect, it } from "vitest";
import { renderTemplate } from "./templates";
import { EVENT_CATEGORY } from "./types";
import type { NotificationEventType } from "./types";

describe("renderTemplate", () => {
  it("formats integer paise as rupees for display, never as a float amount", () => {
    const message = renderTemplate("payment_due", {
      sessionTitle: "BPSC Mains Crash Course",
      amountPaise: 9900,
    });
    expect(message.body).toContain("Rs 99.00");
  });

  it("quotes a real class title, and never quotes the fallback", () => {
    expect(renderTemplate("refund_processed", { amountPaise: 9900, sessionTitle: "SQL drills" }).body)
      .toBe(`Rs 99.00 has been refunded for "SQL drills".`);
    expect(renderTemplate("refund_processed", { amountPaise: 9900 }).body)
      .toBe("Rs 99.00 has been refunded for your class.");
    expect(renderTemplate("seat_paid_for_you", { pricePaise: 9900 }).body).toContain("your seat on a class.");
  });

  it("has a non-empty template for every declared event type", () => {
    const eventTypes = Object.keys(EVENT_CATEGORY) as NotificationEventType[];
    for (const eventType of eventTypes) {
      const message = renderTemplate(eventType, {});
      expect(message.subject.length).toBeGreaterThan(0);
      expect(message.body.length).toBeGreaterThan(0);
    }
  });

  it("falls back to generic copy when payload fields are missing", () => {
    const message = renderTemplate("session_rescheduled", {});
    expect(message.body).toContain("Your class");
  });
});
