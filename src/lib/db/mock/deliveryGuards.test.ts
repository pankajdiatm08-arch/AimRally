import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import { MockStore } from "./store";
import {
  classReleaseVerdict, milestoneDeliveryVerdict, partDeliveryVerdict, partStartsAtMs, utcStamp,
} from "./deliveryGuards";

/**
 * 255 and 258. The SAME truth tables as the proof blocks in
 * `supabase/migrations/255_a_milestone_cannot_be_delivered_before_its_class_runs.sql`
 * and `258_a_part_is_delivered_only_after_that_part_began.sql`, row for row,
 * so the mock and Postgres cannot quietly disagree about when a part may be
 * marked delivered or a tranche released.
 */
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const t0 = Date.parse("2026-10-11T01:00:00Z");
const p2 = Date.parse("2026-10-11T02:00:00Z");

/** Both migrations: 258 redefines `class_release_verdict`'s held-tranche text. */
const SQL = [
  "255_a_milestone_cannot_be_delivered_before_its_class_runs.sql",
  "258_a_part_is_delivered_only_after_that_part_began.sql",
].map((f) => readFileSync(join(process.cwd(), "supabase", "migrations", f), "utf8")).join("\n");

describe("partDeliveryVerdict (258) — when a part's own milestone may be marked", () => {
  const v = partDeliveryVerdict;

  it("refuses an unknown class, a class that did not run, and a part outside the class", () => {
    expect(v(null, t0, p2, null, p2)).toMatch(/^NOT_FOUND/);
    expect(v("mentor_no_show", t0, p2, p2, p2 + HOUR)).toMatch(/^CLASS_DID_NOT_RUN/);
    expect(v("live", t0, null, t0, t0 + HOUR)).toMatch(/^PART_NOT_IN_CLASS/);
  });

  it("refuses Part 2 while Part 1 runs — the class has begun, the part has not", () => {
    expect(v("live", t0, p2, t0 + 30 * MIN, t0 + 30 * MIN))
      .toBe("TOO_EARLY: this part starts at 11 Oct 2026 02:00 UTC, and it cannot be marked delivered before then");
  });

  it("refuses a part of a class never opened, and presence that ended before the part began", () => {
    expect(v("confirmed", t0, p2, p2, p2 + 5 * MIN)).toMatch(/^NO_DELIVERY_EVIDENCE/);
    expect(v("live", t0, p2, t0 + 50 * MIN, p2 + 10 * MIN))
      .toBe("NO_DELIVERY_EVIDENCE: no partner of this class was in its live room after this part began");
  });

  it("allows a part that ran with its partner present", () => {
    expect(v("live", t0, p2, p2 + 5 * MIN, p2 + 10 * MIN)).toBeNull();
  });
});

describe("partStartsAtMs (258) — the same timetable as session_chapter_plan (119)", () => {
  const store = new MockStore();
  store.rows("sessions").push({ id: "s1", scheduled_at: new Date(t0).toISOString() });
  store.rows("session_chapters").push(
    // Out of order on purpose: (sort_order, id) decides, not insertion.
    { id: "c3", session_id: "s1", sort_order: 3, duration_minutes: 45 },
    { id: "c1", session_id: "s1", sort_order: 1, duration_minutes: 60 },
    { id: "c2", session_id: "s1", sort_order: 2, duration_minutes: 30 },
    { id: "x1", session_id: "other", sort_order: 1, duration_minutes: 600 },
  );

  it("starts each part after every earlier part's duration", () => {
    expect(partStartsAtMs(store, "s1", "c1")).toBe(t0);
    expect(partStartsAtMs(store, "s1", "c2")).toBe(t0 + 60 * MIN);
    expect(partStartsAtMs(store, "s1", "c3")).toBe(t0 + 90 * MIN);
  });

  it("knows nothing of another class's part", () => {
    expect(partStartsAtMs(store, "s1", "x1")).toBeNull();
  });
});

describe("milestoneDeliveryVerdict — when a part may be marked delivered", () => {
  const v = milestoneDeliveryVerdict;

  it("refuses an unknown class", () => {
    expect(v(null, t0, null, t0)).toMatch(/^NOT_FOUND/);
  });

  it("refuses a class that did not run, whatever the clock and presence say", () => {
    for (const s of ["cancelled", "mentor_no_show", "not_held"]) {
      expect(v(s, t0, t0, t0 + HOUR), s).toMatch(/^CLASS_DID_NOT_RUN/);
    }
  });

  it("refuses before the class starts — the reviewer's case", () => {
    expect(v("live", t0, t0 + MIN, t0 - MIN)).toMatch(/^TOO_EARLY/);
    expect(v("confirmed", t0, null, t0 - 2 * DAY)).toMatch(/^TOO_EARLY/);
  });

  it("refuses a class that was never opened", () => {
    expect(v("scheduled", t0, null, t0 + HOUR)).toMatch(/^NO_DELIVERY_EVIDENCE/);
    expect(v("confirmed", t0, t0 + 5 * MIN, t0 + HOUR)).toMatch(/^NO_DELIVERY_EVIDENCE/);
  });

  it("refuses without the partner in the room after the start", () => {
    expect(v("live", t0, null, t0 + HOUR)).toMatch(/^NO_DELIVERY_EVIDENCE/);
    expect(v("completed", t0, t0 - 10 * MIN, t0 + DAY)).toMatch(/^NO_DELIVERY_EVIDENCE/);
  });

  it("allows a class that ran with its partner present", () => {
    expect(v("live", t0, t0 + 20 * MIN, t0 + 30 * MIN)).toBeNull();
    expect(v("completed", t0, t0 + 50 * MIN, t0 + 2 * DAY)).toBeNull();
  });
});

describe("classReleaseVerdict — when a payout may be written", () => {
  const v = classReleaseVerdict;

  it("leaves an unknown class to the foreign key", () => {
    expect(v(null, null, false, t0)).toBeNull();
  });

  it("refuses a class that is not completed — including a no-show found later", () => {
    expect(v("live", t0, false, t0 + DAY)).toMatch(/^SESSION_NOT_COMPLETED/);
    expect(v("mentor_no_show", t0, false, t0 + DAY)).toMatch(/^SESSION_NOT_COMPLETED/);
  });

  it("refuses before the class's scheduled end", () => {
    expect(v("completed", t0, false, t0 - MIN)).toMatch(/^CLASS_NOT_OVER/);
    expect(v("completed", null, false, t0)).toMatch(/^CLASS_NOT_OVER/);
  });

  it("holds a tranche whose milestone was marked before the teaching it covers began", () => {
    expect(v("completed", t0, true, t0 + DAY)).toMatch(/^DELIVERY_UNPROVEN/);
  });

  it("allows a completed class past its end", () => {
    expect(v("completed", t0, false, t0 + MIN)).toBeNull();
  });
});

describe("the two drivers say the same words", () => {
  it("formats an instant exactly as to_char(… 'DD Mon YYYY HH24:MI') does", () => {
    expect(utcStamp(Date.parse("2026-10-11T01:25:33.566Z"))).toBe("11 Oct 2026 01:25");
    expect(utcStamp(Date.parse("2026-01-02T09:05:00Z"))).toBe("02 Jan 2026 09:05");
  });

  it("every fixed refusal sentence in the mock appears verbatim in migrations 255/258", () => {
    const fixed = [
      milestoneDeliveryVerdict(null, t0, null, t0),
      milestoneDeliveryVerdict("scheduled", t0, null, t0 + HOUR),
      milestoneDeliveryVerdict("live", t0, null, t0 + HOUR),
      classReleaseVerdict("live", t0, false, t0 + DAY),
      classReleaseVerdict("completed", t0, true, t0 + DAY),
      partDeliveryVerdict("live", t0, null, t0, t0 + HOUR),
      partDeliveryVerdict("live", t0, p2, t0 + 50 * MIN, p2 + 10 * MIN),
    ];
    for (const sentence of fixed) {
      expect(SQL, String(sentence)).toContain(String(sentence));
    }
    // The interpolated ones: the fixed text on either side of the value.
    for (const part of [
      "CLASS_DID_NOT_RUN: this class is recorded as ",
      ", so nothing in it can be marked delivered",
      "TOO_EARLY: this class starts at ",
      " UTC, and nothing in it can be marked delivered before then",
      "CLASS_NOT_OVER: this class is scheduled to finish at ",
      ", and nothing is released before then",
      "TOO_EARLY: this part starts at ",
      " UTC, and it cannot be marked delivered before then",
    ]) {
      expect(SQL, part).toContain(part);
    }
  });
});
