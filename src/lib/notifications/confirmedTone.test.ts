import { describe, expect, it } from "vitest";
import { renderTemplate } from "./templates";
import { TONE_LABEL, toneOf } from "./tone";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  NOTHING READS "DONE" WHILE MONEY IS STILL OWED
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  REGRESSION TEST FOR A DEFECT FOUND IN THE SCREENSHOT SET:
 *
 *          DONE · Your class is confirmed
 *          Complete payment of Rs 1299.00 to confirm your seat.
 *
 *      `session_confirmed` is toned by EVENT TYPE, and the event type is
 *      the same whether or not the learner has paid. So the badge said the
 *      task was finished while the sentence underneath asked for ₹1,299.
 *
 *      The failure mode is not cosmetic: a learner who trusts the badge
 *      stops reading and loses the seat when the hold expires. What is
 *      confirmed is that the CLASS WILL RUN; the seat is a separate fact.
 */

const label = (tone: ReturnType<typeof toneOf>) => TONE_LABEL[tone];

describe("session_confirmed tells the truth about what is done", () => {
  const base = {
    sessionTitle: "BPSC Mains answer structure",
    scheduledAt: "2026-10-02T09:30:00.000Z",
    mentorName: "Sanjay",
    pricePaise: 129_900,
  };

  it("an UNPAID seat is Action needed, never Done", () => {
    const m = renderTemplate("session_confirmed", { ...base, free: false });

    expect(m.tone).toBe("urgent");
    expect(label(m.tone ?? toneOf("session_confirmed"))).toBe("Action needed");
    expect(m.body).toContain("Complete payment");
  });

  it("…and its subject does not claim the seat is confirmed", () => {
    // "Your class is confirmed" next to "pay to confirm your seat" is the
    // same contradiction one line up.
    const m = renderTemplate("session_confirmed", { ...base, free: false });

    expect(m.subject).toBe("Your class will run");
    expect(m.subject).not.toContain("seat");
  });

  // The positive label was "Done"; the UI review read it as an action on a
  // card that is itself a button, so it is now "Good news". The rule is the same.
  it("a FREE class is good news, and never asks for money", () => {
    const m = renderTemplate("session_confirmed", { ...base, free: true });

    expect(m.tone).toBe("positive");
    expect(label(m.tone ?? toneOf("session_confirmed"))).toBe("Good news");
    expect(m.subject).toBe("Your seat is confirmed");
    expect(m.body).not.toMatch(/Complete payment|₹|Rs/);
  });

  it("a PAID seat is Done, and says the seat is held", () => {
    const m = renderTemplate("session_confirmed", { ...base, free: false, paid: true });

    expect(m.tone).toBe("positive");
    expect(m.subject).toBe("Your seat is confirmed");
    expect(m.body).toContain("paid for and held");
    expect(m.body).not.toContain("Complete payment");
  });

  it("the invariant, stated directly: Done never co-occurs with a payment demand", () => {
    for (const payload of [
      { ...base, free: false },
      { ...base, free: true },
      { ...base, free: false, paid: true },
      { ...base, free: false, captured: true },
      { free: false, captured: true },
      // Missing flags: the safe reading is that money may still be owed.
      { ...base },
    ]) {
      const m = renderTemplate("session_confirmed", payload);
      const tone = m.tone ?? toneOf("session_confirmed");
      const demandsPayment = /Complete payment/.test(m.body);

      expect(
        tone === "positive" && demandsPayment,
        `"${label(tone)}" beside "${m.body}"`
      ).toBe(false);
    }
  });

  it("defaults to Action needed when the payload says nothing about payment", () => {
    /*
     * Fail closed (rule 7). An absent `free`/`paid` must not be read as
     * "nothing to pay" — that is the branch that produced the bug.
     */
    const m = renderTemplate("session_confirmed", base);
    expect(m.tone).toBe("urgent");
  });

  it("leaves every other event's tone to the event type", () => {
    // The override is for this one event. A template that starts setting
    // tone everywhere defeats the exhaustive `EVENT_TONE` map.
    expect(renderTemplate("refund_processed", { amountPaise: 100 }).tone).toBeUndefined();
    expect(renderTemplate("session_cancelled", { sessionTitle: "x" }).tone).toBeUndefined();
  });
});

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A PAYER IS NEVER ASKED TO PAY, AND A MISSING FIELD IS NEVER FAKED
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  REGRESSION TEST FOR THE CAPTURE NOTICE. The webhook sent only
 *      `{ sessionTitle: "your session", free: false }`, so somebody who had
 *      just paid read:
 *
 *          Action needed · Your class will run
 *          "your session" is confirmed for its deadline with your mentor.
 *          Complete payment of Rs 999.00 to confirm your seat.
 *
 *      Three defects in one notice: a payment demand after payment, a quoted
 *      placeholder that looks like a class name, and "its deadline" where a
 *      time belongs.
 */
describe("session_confirmed with full, partial and empty payloads", () => {
  const ISO = "2026-10-02T09:30:00.000Z";
  // Computed with the template's own formatter settings, so the assertions
  // hold whatever ICU build the runner has.
  const WHEN = `${new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata",
  }).format(new Date(ISO))} IST`;
  const full = {
    sessionTitle: "BPSC Mains answer structure",
    scheduledAt: ISO,
    mentorName: "Sanjay",
    pricePaise: 99_900,
  };

  it("PAID, full payload: the exact sentence, and nothing asks for money", () => {
    const m = renderTemplate("session_confirmed", { ...full, free: false, captured: true, paid: true });
    expect(m.tone).toBe("positive");
    expect(m.subject).toBe("Your seat is confirmed");
    expect(m.body).toBe(
      `"BPSC Mains answer structure" is confirmed for ${WHEN} with Sanjay. Your seat is paid for and held.`
    );
  });

  it("FREE, full payload: unchanged for the campaign path", () => {
    const m = renderTemplate("session_confirmed", { ...full, free: true });
    expect(m.body).toBe(
      `"BPSC Mains answer structure" is confirmed for ${WHEN} with Sanjay. Nothing to pay — your seat is already held.`
    );
  });

  it("UNPAID, full payload: unchanged for the campaign path", () => {
    const m = renderTemplate("session_confirmed", { ...full, free: false });
    expect(m.tone).toBe("urgent");
    expect(m.body).toBe(
      `"BPSC Mains answer structure" is confirmed for ${WHEN} with Sanjay. Complete payment of Rs 999.00 to confirm your seat.`
    );
  });

  it("no title: 'Your class is confirmed', with no quotes", () => {
    const m = renderTemplate("session_confirmed", { scheduledAt: ISO, mentorName: "Sanjay", paid: true });
    expect(m.body).toBe(`Your class is confirmed for ${WHEN} with Sanjay. Your seat is paid for and held.`);
    expect(m.body).not.toContain('"');
  });

  it("no date, or one that does not parse: the 'for …' clause is left out, never 'its deadline'", () => {
    const rest = { sessionTitle: full.sessionTitle, mentorName: "Sanjay" };
    for (const payload of [rest, { ...rest, scheduledAt: "" }, { ...rest, scheduledAt: "not-a-date" }]) {
      const m = renderTemplate("session_confirmed", { ...payload, paid: true });
      expect(m.body).toBe('"BPSC Mains answer structure" is confirmed with Sanjay. Your seat is paid for and held.');
    }
  });

  it("no partner name: the 'with …' clause is left out", () => {
    const m = renderTemplate("session_confirmed", { sessionTitle: full.sessionTitle, scheduledAt: ISO, paid: true });
    expect(m.body).toBe(`"BPSC Mains answer structure" is confirmed for ${WHEN}. Your seat is paid for and held.`);
  });

  it("nothing at all: a plain sentence, no stand-ins", () => {
    const m = renderTemplate("session_confirmed", { paid: true });
    expect(m.body).toBe("Your class is confirmed. Your seat is paid for and held.");
    expect(m.body).not.toMatch(/its deadline|your mentor|your session/);
  });

  it("CAPTURED but the seat was not read back: says the money arrived, claims no seat, asks for nothing", () => {
    const m = renderTemplate("session_confirmed", { ...full, free: false, captured: true });
    expect(m.tone).toBe("neutral");
    expect(m.subject).toBe("Payment received");
    expect(m.body).toBe(
      `We have received the payment for your seat in "BPSC Mains answer structure". The class is on ${WHEN}. ` +
      "Please do not pay again — the class page shows whether your seat is held."
    );
    expect(m.body).not.toMatch(/Complete payment|paid for and held|Rs /);
  });

  it("CAPTURED with nothing else known: still no payment demand and no placeholder", () => {
    const m = renderTemplate("session_confirmed", { free: false, captured: true, pricePaise: 99_900 });
    expect(m.body).toBe(
      "We have received the payment for your seat. Please do not pay again — the class page shows whether your seat is held."
    );
  });

  it("paid wins over captured, so the bell's seat check (seatState.ts) upgrades the notice", () => {
    const m = renderTemplate("session_confirmed", { ...full, captured: true, paid: true });
    expect(m.subject).toBe("Your seat is confirmed");
  });

  it("leaves whenIn's fallback alone for the templates that want it", () => {
    // A campaign's closing time genuinely is "its deadline"; only the class
    // notice stopped using that fallback.
    expect(renderTemplate("campaign_expiring", {}).body).toContain("closes on its deadline");
  });
});
