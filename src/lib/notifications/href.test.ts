import { describe, expect, it } from "vitest";
import { notificationHref } from "./href";

describe("notificationHref", () => {
  it("maps plain session-shaped entity ids to the session page", () => {
    expect(notificationHref("session_cancelled", "session-1")).toBe("/sessions/session-1");
    expect(notificationHref("reminder_24h", "session-1")).toBe("/sessions/session-1");
    expect(notificationHref("seat_paid_for_you", "session-1")).toBe("/sessions/session-1");
  });

  it("strips a composite entity id down to the session id", () => {
    expect(notificationHref("session_reviewed", "session-1:rater-2")).toBe("/sessions/session-1");
    expect(notificationHref("session_rescheduled", "session-1:2026-09-01T00:00:00Z")).toBe("/sessions/session-1");
  });

  it("maps campaign events to the campaign page", () => {
    expect(notificationHref("pool_reached_floor", "campaign-1")).toBe("/campaigns/campaign-1");
    expect(notificationHref("campaign_expiring", "campaign-1")).toBe("/campaigns/campaign-1");
  });

  it("maps money events to the order they concern", () => {
    expect(notificationHref("refund_processed", "order-1:evt-99")).toBe("/orders/order-1");
    expect(notificationHref("payment_due", "anything")).toBe("/orders");
  });

  it("maps verification and payout events to fixed hub pages, ignoring the entity id", () => {
    expect(notificationHref("verification_approved", "submission-1")).toBe("/mentor/verify");
    expect(notificationHref("payout_failed", "payout-1")).toBe("/mentor/payouts");
  });

  it("never exposes a per-match or per-topic page for aggregate-identity events", () => {
    expect(notificationHref("pool_match_found", "pool-match:anchor-1:participant-2")).toBe("/search");
    expect(notificationHref("topic_first_session", "topic:gate-cse")).toBe("/topics");
  });
});
