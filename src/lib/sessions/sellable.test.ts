import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sellableState, sessionEndsAt, unsellableNotice } from "./sellable";

/**
 * The defect this file specifies:
 *
 *   BPSC GS foundation — 4 chapters · status `scheduled` · all 4 finished
 *   → "Seats left: 11", "will run", ₹1,899.
 *
 * Every component involved was internally consistent. Nothing asserted the
 * sentence between them, so this is that sentence.
 */
const HOUR = 3_600_000;
const now = new Date("2026-09-12T12:00:00.000Z");
const at = (offsetHours: number) => new Date(now.getTime() + offsetHours * HOUR).toISOString();

describe("sellableState", () => {
  it("sells a class that has not started", () => {
    const v = sellableState(
      { scheduledAt: at(24), durationMinutes: 90, status: "scheduled" }, now
    );
    expect(v.sellable).toBe(true);
    expect(v.reason).toBeNull();
  });

  it("still sells a class that is under way — late join is a real product", () => {
    // Half an hour into a 90-minute class. Somebody may legitimately join.
    const v = sellableState(
      { scheduledAt: at(-0.5), durationMinutes: 90, status: "scheduled" }, now
    );
    expect(v.sellable).toBe(true);
  });

  it("REFUSES a class that has already ended, however it is labelled", () => {
    /*
     * The whole bug in one assertion. `status` is still `scheduled` — a rule
     * keyed on status would have agreed with the bug, so this must not be.
     */
    const v = sellableState(
      { scheduledAt: at(-72), durationMinutes: 90, status: "scheduled" }, now
    );
    expect(v.sellable).toBe(false);
    expect(v.reason).toBe("finished");
  });

  it("REFUSES a programme whose every part has finished", () => {
    const v = sellableState({
      scheduledAt: at(-168),
      durationMinutes: 240,
      status: "scheduled",
      milestones: [
        { endsAt: at(-167) }, { endsAt: at(-166) },
        { endsAt: at(-165) }, { endsAt: at(-164) },
      ],
    }, now);
    expect(v.sellable).toBe(false);
    expect(v.reason).toBe("finished");
  });

  it("sells a programme while ANY part is still to come", () => {
    const v = sellableState({
      scheduledAt: at(-2),
      durationMinutes: 60,
      status: "scheduled",
      milestones: [{ endsAt: at(-1) }, { endsAt: at(+3) }],
    }, now);
    expect(v.sellable).toBe(true);
  });

  it("takes the LATER of the class duration and its parts", () => {
    /*
     * The two can disagree. Between refusing a sale a moment early and
     * selling something a moment after it ends, only one is recoverable by
     * the learner — so the later end wins and this stays sellable.
     */
    const byParts = sellableState({
      scheduledAt: at(-2), durationMinutes: 30, status: "scheduled",
      milestones: [{ endsAt: at(+1) }],
    }, now);
    expect(byParts.sellable).toBe(true);

    const byDuration = sellableState({
      scheduledAt: at(-1), durationMinutes: 180, status: "scheduled",
      milestones: [{ endsAt: at(-0.5) }],
    }, now);
    expect(byDuration.sellable).toBe(true);
  });

  it("refuses cancelled and completed for their own reasons", () => {
    expect(sellableState({ scheduledAt: at(24), durationMinutes: 60, status: "cancelled" }, now))
      .toMatchObject({ sellable: false, reason: "cancelled" });
    expect(sellableState({ scheduledAt: at(24), durationMinutes: 60, status: "completed" }, now))
      .toMatchObject({ sellable: false, reason: "completed" });
  });

  it("treats an unparseable date as not sellable rather than open", () => {
    // Fail closed on money (rule 7). A class whose start cannot be read is
    // not a class anybody should be charged for.
    expect(sellableState({ scheduledAt: "not a date", durationMinutes: 60, status: "scheduled" }, now).sellable)
      .toBe(false);
  });
});

describe("sessionEndsAt", () => {
  it("is the start plus the duration when there are no parts", () => {
    expect(sessionEndsAt({ scheduledAt: at(0), durationMinutes: 90, status: "scheduled" }).toISOString())
      .toBe(at(1.5));
  });
});

describe("the notice never invites a purchase", () => {
  it("never implies scarcity or shows a price", () => {
    for (const reason of ["cancelled", "completed", "finished"] as const) {
      const { heading, detail } = unsellableNotice(reason);
      const text = `${heading} ${detail}`.toLowerCase();
      /*
       * "Sold out" and "seats left" would send a learner away to wait for a
       * seat that will never appear. A price would invite them to try to pay
       * something the database will refuse.
       */
      for (const forbidden of ["sold out", "seats left", "seat left", "will run", "₹", "book now", "hurry"]) {
        expect(text, `"${forbidden}" in the ${reason} notice`).not.toContain(forbidden);
      }
      expect(heading.length).toBeGreaterThan(0);
      expect(detail.length).toBeGreaterThan(0);
    }
  });
});

/**
 * ⚠️  THE DISPLAY RULE AND THE DATABASE RULE MUST NOT DRIFT.
 *
 *     186 is the authority: a trigger on `payment_orders` refuses an order
 *     for a finished class. This module only decides what the page SHOWS. If
 *     the two ever disagree the product gets one of two bad outcomes — a
 *     button that errors, or a purchase the page offered and the server took
 *     anyway.
 *
 *     There is no way to execute plpgsql from a unit test, so this asserts
 *     the narrower thing that is checkable: that the SQL still expresses the
 *     same two ideas this file does. It is a tripwire on edits to 186, not a
 *     proof — `probe:finished-classes` is the proof.
 */
describe("186 still says the same thing as this file", () => {
  const sql = readFileSync(
    join(process.cwd(), "supabase/migrations/186_nothing_finished_is_for_sale.sql"),
    "utf8"
  );

  it("derives the end from the class start plus the greater of duration and parts", () => {
    expect(sql).toMatch(/create or replace function public\.session_ends_at/);
    expect(sql).toContain("greatest(");
    expect(sql).toContain("sum(c.duration_minutes)");
  });

  it("does not decide sellability from status alone", () => {
    // The bug was a finished class still marked `scheduled`.
    expect(sql).toMatch(/session_ends_at\(s\.id\) > now\(\)/);
  });

  it("guards inserts, and only inserts", () => {
    // Capture, release and refund all legitimately happen after the class
    // ends; a broader trigger would strand money rather than protect it.
    expect(sql).toMatch(/before insert on public\.payment_orders/);
    expect(sql).not.toMatch(/before insert or update on public\.payment_orders/);
  });
});
