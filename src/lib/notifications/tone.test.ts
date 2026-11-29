import { describe, expect, it } from "vitest";
import { EVENT_TONE, TONE_ACCENT, TONE_LABEL, TONE_TEXT, toneOf } from "./tone";
import { EVENT_CATEGORY } from "./types";

describe("notification tone", () => {
  /**
   * The compile-time `Record<NotificationEventType, …>` already forces
   * exhaustiveness, but only against the type. This asserts it against the
   * other runtime map, so an event type added to one and not the other is
   * caught even if the union is widened loosely.
   */
  it("classifies exactly the events that exist", () => {
    expect(Object.keys(EVENT_TONE).sort()).toEqual(Object.keys(EVENT_CATEGORY).sort());
  });

  it("falls open to neutral for an event the browser has not heard of", () => {
    // A newer deploy can write an event type this bundle does not know.
    // An accent is cosmetic, so it renders plainly rather than throwing.
    expect(toneOf("some_event_from_the_future")).toBe("neutral");
    expect(toneOf("")).toBe("neutral");
  });

  it("keeps urgent and critical visually distinct", () => {
    // Collapsing "this expires" into "this went wrong" is what causes
    // notification fatigue. Different token, different word.
    expect(TONE_ACCENT.urgent).not.toBe(TONE_ACCENT.critical);
    expect(TONE_TEXT.urgent).not.toBe(TONE_TEXT.critical);
    expect(TONE_LABEL.urgent).not.toBe(TONE_LABEL.critical);
  });

  it("gives every tone a word, so colour is never the only signal", () => {
    for (const tone of ["positive", "urgent", "critical", "neutral"] as const) {
      expect(TONE_LABEL[tone].trim().length).toBeGreaterThan(0);
    }
  });

  it("puts money-at-risk events on the critical tone", () => {
    expect(EVENT_TONE.payout_failed).toBe("critical");
    expect(EVENT_TONE.mentor_no_show).toBe("critical");
    expect(EVENT_TONE.recovery_case_opened).toBe("critical");
  });

  it("puts deadline events on urgent, not critical", () => {
    expect(EVENT_TONE.campaign_expiring).toBe("urgent");
    expect(EVENT_TONE.payment_due).toBe("urgent");
    expect(EVENT_TONE.reminder_1h).toBe("urgent");
  });

  it("treats a completed refund as good news", () => {
    // It is the resolution of a problem, not the problem.
    expect(EVENT_TONE.refund_processed).toBe("positive");
    expect(EVENT_TONE.dispute_resolved).toBe("positive");
  });
});
