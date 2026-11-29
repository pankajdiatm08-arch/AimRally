import { describe, expect, it } from "vitest";
import { terms } from "@/config/terminology";
import { systemFaqEntries, type FaqFacts } from "./systemEntries";

const PAID: FaqFacts = {
  free: false,
  pricePaise: 29900,
  scheduledAt: "2026-11-04T13:30:00.000Z",
  timezone: "Asia/Kolkata",
  durationMinutes: 90,
  mode: "video",
  partnerName: "Asha Verma",
  verifiedTitle: "BPSC 2024 Mains Qualifier",
  refundTier: "standard",
  refundFarHours: 168,
  refundNearHours: 48,
  refundBpsFar: 10000,
  refundBpsMid: 5000,
  refundBpsNear: 0,
  refundBpsNoShow: 0,
  nonDeliveryBps: 10000,
  certificatesEnabled: false,
};

const key = (facts: FaqFacts, k: string) =>
  systemFaqEntries(facts, terms).find((e) => e.key === k);

describe("the generated entries", () => {
  it("always answers refunds, who is teaching and when", () => {
    expect(systemFaqEntries(PAID, terms).map((e) => e.key)).toEqual([
      "refund",
      "teacher",
      "schedule",
    ]);
  });

  /**
   * ⚠️  THE FLOOR COMES FIRST AND IS UNCONDITIONAL. A tier that refunds
   *     nothing under 48 hours is fine; a screen that lets a learner read
   *     that and conclude a CANCELLED class keeps their money is not. 022
   *     pins the floor with a CHECK constraint for the same reason.
   */
  it("states the full non-delivery refund before any tier band", () => {
    const answer = key(PAID, "refund")!.answer;
    expect(answer).toContain("every rupee back");
    const floorAt = answer.indexOf("every rupee back");
    const bandsAt = answer.indexOf("change your mind");
    expect(floorAt).toBeLessThan(bandsAt);
  });

  it("reads the bands off the basis points rather than hardcoding percentages", () => {
    const answer = key(PAID, "refund")!.answer;
    expect(answer).toContain("all of it back more than 168 hours before");
    expect(answer).toContain("half of it between 48 and 168 hours before");
    expect(answer).toContain("none of it after that");
  });

  it("says there is nothing to refund on a free pool, not that there are no refunds", () => {
    const answer = key({ ...PAID, free: true, pricePaise: 0 }, "refund")!.answer;
    expect(answer).toContain("nothing to refund");
    expect(answer).not.toContain("every rupee back");
  });

  it("quotes the verified title and says it is not self-described", () => {
    const answer = key(PAID, "teacher")!.answer;
    expect(answer).toContain("BPSC 2024 Mains Qualifier");
    expect(answer).toContain("not a claim they wrote about themselves");
  });

  it("says nobody has taken it on yet rather than inventing a teacher", () => {
    const answer = key({ ...PAID, verifiedTitle: null, partnerName: null }, "teacher")!.answer;
    expect(answer).toContain("has taken this on yet");
  });

  /**
   * ⚠️  THE INSTANT IS HANDED BACK RAW. `<SessionTime>` is the only
   *     component allowed to render one, because it shows the class's
   *     canonical zone AND the viewer's local time. A formatted string in
   *     `answer` would be the server's timezone, silently.
   */
  it("hands the schedule back as an instant plus a zone, never as formatted text", () => {
    const entry = key(PAID, "schedule")!;
    expect(entry.instant).toEqual({
      utc: "2026-11-04T13:30:00.000Z",
      timezone: "Asia/Kolkata",
    });
    expect(entry.answer).not.toMatch(/\d{1,2}:\d{2}/);
    expect(entry.answer).toContain("1 hour 30 minutes");
    expect(entry.answer).toContain("on video");
  });

  it("says there is no date yet rather than leaving the question unanswered", () => {
    const entry = key({ ...PAID, scheduledAt: null }, "schedule")!;
    expect(entry.instant).toBeUndefined();
    expect(entry.answer).toContain("No date yet");
  });

  it("omits the certificate entry entirely when there is no certificate", () => {
    expect(key(PAID, "certificate")).toBeUndefined();
  });

  it("says ATTENDANCE and explicitly disclaims a result when there is one", () => {
    const answer = key({ ...PAID, certificatesEnabled: true }, "certificate")!.answer;
    expect(answer).toContain("ATTENDANCE");
    expect(answer).toContain("nothing about selection, rank or any result");
  });

  it("does not put the partner term in as a literal", () => {
    const renamed = { ...terms, partner: "Coach", partnerLower: "coach" };
    const answer = systemFaqEntries({ ...PAID, verifiedTitle: null, partnerName: null }, renamed)
      .find((e) => e.key === "teacher")!.answer;
    expect(answer).toContain("Coach");
    expect(answer).not.toContain("Learning Partner");
  });
});
