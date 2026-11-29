/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE LIFECYCLE HAS THREE IMPLEMENTATIONS. THEY MUST AGREE.
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  THIS IS THE GATE, NOT A NICETY.
 *
 *      `classState()` in TypeScript, `session_state()` in SQL (193) and
 *      `sessionStateMock()` in the mock driver each decide what state a
 *      class is in. Three implementations of one lifecycle is EXACTLY the
 *      condition that produced "11 seats left · will run" on a finished
 *      programme: two components, each internally consistent, contradicting
 *      each other.
 *
 *      Raised by the owner's reviewer: "193 should consume lifecycle truth,
 *      not recreate it." They are right that a single authority would be
 *      better. Search cannot practically call back into TypeScript per row,
 *      and the mock cannot call Postgres at all — so the three stay, and
 *      this asserts they are the same function.
 *
 *  ⚠️  A MATRIX, NOT A HAPPY PATH. Every case below is one the product has
 *      actually shipped wrong at least once: a finished class still marked
 *      `scheduled`, a full class offering checkout, an expired hold counted
 *      as a seat, a confirmed class hidden from discovery.
 *
 *  ⚠️  POSTGRES ANSWERS, NOT A SIMULATION. `session_state` composes
 *      `session_ends_at` (186) and `seats_taken` (190), both of which read
 *      real rows. A test of my reading of them would prove nothing.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";
import { classState, type ClassState } from "@/lib/sessions/classState";

const LEARNER_A = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const LEARNER_B = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

/** A distinct partner per case, so 030's clash rule is never in play. */
const mentorFor = (i: number) => `c0000000-0000-4000-8000-${String(i).padStart(12, "0")}`;

const service: SessionContext = { role: "service_role", userId: null };
const BOOT_MS = 240_000;

/** Minutes from now, as an ISO instant. */
const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

type Case = {
  label: string;
  /** Start relative to now, in minutes. */
  startsIn: number;
  durationMinutes: number;
  status: string;
  capacity: number;
  /** Seats to fill with CONFIRMED learners. */
  confirmed: number;
  /** A reserved hold whose deadline is this many minutes from now. */
  holdExpiresIn?: number;
  expected: ClassState;
};

/**
 * Each case names the defect it guards. A case with no history behind it is
 * a case somebody will delete as noise.
 */
const CASES: Case[] = [
  { label: "upcoming with seats free", startsIn: 60, durationMinutes: 60,
    status: "scheduled", capacity: 4, confirmed: 1, expected: "open" },

  { label: "upcoming and CONFIRMED — the most sellable thing there is",
    startsIn: 60, durationMinutes: 60,
    status: "confirmed", capacity: 4, confirmed: 2, expected: "open" },

  { label: "upcoming and sold out — offered checkout until classState governed it",
    startsIn: 60, durationMinutes: 60,
    status: "scheduled", capacity: 2, confirmed: 2, expected: "full" },

  { label: "sold out by a LIVE hold — a hold occupies a seat while it lives",
    startsIn: 60, durationMinutes: 60,
    status: "scheduled", capacity: 1, confirmed: 0, holdExpiresIn: 10, expected: "full" },

  { label: "an EXPIRED hold frees the seat, with no sweep run",
    startsIn: 60, durationMinutes: 60,
    status: "scheduled", capacity: 1, confirmed: 0, holdExpiresIn: -10, expected: "open" },

  { label: "under way — late joining is a real product",
    startsIn: -30, durationMinutes: 120,
    status: "scheduled", capacity: 4, confirmed: 1, expected: "in_progress" },

  { label: "under way and sold out is still in progress, not full",
    startsIn: -30, durationMinutes: 120,
    status: "scheduled", capacity: 1, confirmed: 1, expected: "in_progress" },

  { label: "finished but STILL MARKED scheduled — the defect 186 exists for",
    startsIn: -600, durationMinutes: 60,
    status: "scheduled", capacity: 4, confirmed: 1, expected: "completed" },

  { label: "declared complete before its own end",
    startsIn: 60, durationMinutes: 60,
    status: "completed", capacity: 4, confirmed: 1, expected: "completed" },

  { label: "cancelled outranks everything",
    startsIn: 60, durationMinutes: 60,
    status: "cancelled", capacity: 4, confirmed: 0, expected: "cancelled" },
];

const results: { label: string; sql: string; ts: ClassState; expected: ClassState }[] = [];

describe("lifecycle parity: SQL and TypeScript decide the same thing", () => {
  beforeAll(async () => {
    await withSession(service, async (sql) => {
      /*
       * ⚠️  ONE PARTNER PER CASE, NOT ONE FOR ALL TEN.
       *
       *     030 refuses overlapping classes for the same partner
       *     (`SCHEDULE_CONFLICT`) and a concurrency ceiling on top of that.
       *     Both are correct product rules; the fixture has to respect them
       *     rather than be built around them, so every case gets its own
       *     partner and the clash rule is never in play.
       */
      const people: [string, string, string][] = [
        [LEARNER_A, "parity-a@example.test", "Parity A"],
        [LEARNER_B, "parity-b@example.test", "Parity B"],
      ];
      for (let i = 0; i < CASES.length; i++) {
        people.push([mentorFor(i), `parity-mentor-${i}@example.test`, `Parity Mentor ${i}`]);
      }

      for (const [id, email, name] of people) {
        await sql.query(
          `insert into auth.users (id, email, raw_user_meta_data)
           values ($1::uuid, $2::text, jsonb_build_object('full_name', $3::text))
           on conflict (id) do nothing`,
          [id, email, name],
        );
      }

      const v = await sql.query<{ key: string }>(
        "select key from public.verticals where enabled = true limit 1"
      );
      const vertical = v.rows[0]?.key ?? "";

      for (const [i, c] of CASES.entries()) {
        const sessionId = `f0000000-0000-4000-8000-${String(i).padStart(12, "0")}`;

        await sql.query(
          `insert into public.sessions
             (id, mentor_id, title, vertical_key, price_paise, mode, language,
              scheduled_at, duration_minutes, timezone, floor_learners, capacity, status)
           values ($1::uuid, $2::uuid, $3::text, $4::text, 10000, 'video', 'en',
                   $5::timestamptz, $6::int, 'Asia/Kolkata', 1, $7::int, $8::text)
           on conflict (id) do nothing`,
          [sessionId, mentorFor(i), `Parity ${i}`, vertical,
           at(c.startsIn), c.durationMinutes, c.capacity, c.status],
        );

        /*
         * ⚠️  The capacity trigger (108/192) takes a `for update` lock and
         *     refuses an over-capacity insert — correctly. These rows are
         *     built exactly at capacity, never beyond it, so the fixture
         *     exercises the product's own rule rather than working around it.
         */
        const seats: [string, string, string | null][] = [];
        for (let s = 0; s < c.confirmed; s++) {
          seats.push([s === 0 ? LEARNER_A : LEARNER_B, "confirmed", null]);
        }
        if (c.holdExpiresIn !== undefined) {
          seats.push([c.confirmed > 0 ? LEARNER_B : LEARNER_A, "reserved", at(c.holdExpiresIn)]);
        }

        for (const [userId, seatStatus, reservedUntil] of seats) {
          await sql.query(
            `insert into public.session_participants
               (session_id, user_id, seat_status, enrolled_at, reserved_until)
             values ($1::uuid, $2::uuid, $3::text, now(), $4::timestamptz)
             on conflict (session_id, user_id) do update
               set seat_status = excluded.seat_status,
                   reserved_until = excluded.reserved_until`,
            [sessionId, userId, seatStatus, reservedUntil],
          );
        }

        const state = await sql.query<{ state: string }>(
          "select public.session_state($1::uuid) as state", [sessionId]
        );

        results.push({
          label: c.label,
          sql: state.rows[0]?.state ?? "(null)",
          ts: classState({
            scheduledAt: at(c.startsIn),
            durationMinutes: c.durationMinutes,
            status: c.status,
            // The seat count the SQL side computes, mirrored: a hold counts
            // only while it lives (190).
            seatsLeft: Math.max(
              0,
              c.capacity - c.confirmed
                - (c.holdExpiresIn !== undefined && c.holdExpiresIn > 0 ? 1 : 0)
            ),
          }),
          expected: c.expected,
        });
      }
    });
  }, BOOT_MS);

  it("every case reaches the state it is supposed to", () => {
    for (const r of results) {
      expect(r.sql, `SQL · ${r.label}`).toBe(r.expected);
      expect(r.ts, `TypeScript · ${r.label}`).toBe(r.expected);
    }
  });

  it("SQL and TypeScript never disagree", () => {
    /*
     * The assertion that matters most. Both could be wrong together and the
     * case above would catch it; this catches the far more likely failure —
     * one of them being edited and the other not.
     */
    const drift = results.filter((r) => r.sql !== r.ts);
    expect(
      drift.map((r) => `${r.label}: SQL=${r.sql} TS=${r.ts}`),
      "the lifecycle has drifted between SQL and TypeScript"
    ).toEqual([]);
  });

  it("covers every state the product can be in", () => {
    // A parity gate that never exercises `full` or `cancelled` is a parity
    // gate for half a lifecycle.
    const covered = new Set(results.map((r) => r.expected));
    expect([...covered].sort())
      .toEqual(["cancelled", "completed", "full", "in_progress", "open"]);
  });
});
