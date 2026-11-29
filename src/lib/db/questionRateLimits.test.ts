/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE QUESTION RATE LIMITS, AND THE FACT THAT NOTHING GUARDED THEM
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  WHY THIS EXISTS. Migration 201 needed one extra column on the
 *      `session_questions` insert. The first draft reproduced
 *      `ask_question` FROM MEMORY to add it and silently dropped **both
 *      `consume_rate_limit` calls** — 3/minute and 20/day — along with the
 *      `SESSION_CLOSED` check and the 30-day duplicate window. A migration
 *      about abuse control that removes the rate limiter.
 *
 *      It was caught by reading migration 146 before shipping. **Nothing in
 *      the suite would have caught it**, which is the actual defect: the
 *      limits are the whole anti-spam story for 065's "bounded attention"
 *      and they had no test at either layer.
 *
 *  ⚠️  THE PARITY BLOCK IS THE POINT, NOT THE COUNTING.
 *
 *      Asserting "the 4th question is refused" only proves the MOCK limits
 *      something. The risk is the two drivers drifting — and the drift I
 *      nearly shipped was in the SQL, where a behavioural test on the mock
 *      would have stayed green. So the numbers are read out of the
 *      migration text and compared with the mock's, which fails if either
 *      side moves alone.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { callRpc } from "./mock/rpc";
import { MockStore, type Row } from "./mock/store";

const MENTOR = "00000000-0000-4000-8000-0000000000m1".replace("m1", "0a1");
const ASKER = "00000000-0000-4000-8000-0000000000l1".replace("l1", "0b1");
const PROSPECT = "00000000-0000-4000-8000-0000000000l2".replace("l2", "0b2");
const SESSION = "11111111-1111-4111-8111-00000000bbbb";

let store: MockStore;
const push = (t: string, rows: Row[]): void => { store.rows(t).push(...rows); };

beforeEach(() => {
  store = new MockStore();
  push("profiles", [
    { id: MENTOR, full_name: "Anita Qualifier" },
    { id: ASKER, full_name: "Ravi Learner" },
    { id: PROSPECT, full_name: "Sita Prospect" },
  ]);
  push("role_memberships", [
    { user_id: ASKER, role: "learner", status: "active" },
    { user_id: PROSPECT, role: "learner", status: "active" },
    { user_id: MENTOR, role: "mentor", status: "active" },
  ]);
  push("verticals", [{ key: "bpsc", label: "BPSC", category: "exam", enabled: true }]);
  push("sessions", [{
    id: SESSION, mentor_id: MENTOR, title: "BPSC Mains answer writing",
    description: "", vertical_key: "bpsc", language: "en", price_paise: 0,
    status: "scheduled", scheduled_at: new Date(Date.now() + 3 * 86_400_000).toISOString(),
    duration_minutes: 90, timezone: "Asia/Kolkata", floor_learners: 2,
    capacity: 10, visibility: "public",
  }]);
  /* The asker holds a seat; the prospect deliberately does not. */
  push("session_participants", [
    { session_id: SESSION, user_id: ASKER, seat_status: "confirmed", attended: false },
  ]);
  push("feature_flags", [
    { key: "enableSessionQuestions", enabled: true, rollout: "all", learner_enabled: null, mentor_enabled: null, anonymous_enabled: true },
    { key: "enablePreJoinQuestions", enabled: true, rollout: "all", learner_enabled: null, mentor_enabled: null, anonymous_enabled: true },
    { key: "enableAnonymousQuestions", enabled: true, rollout: "all", learner_enabled: true, mentor_enabled: true, anonymous_enabled: true },
  ]);
});

/*
 * ⚠️  THE CODE IS IN `error.message`. The mock's `fail(message)` returns
 *     `{ error: { message } }` and has no `code` field, so `error?.code`
 *     is `undefined` — which compares false against every expectation and
 *     reads as "the limiter never fired" when it fired correctly. Four
 *     assertions here failed that way before anything was wrong.
 */

/** Each body must be unique, or the DUPLICATE guard answers before the limiter. */
const ask = (n: number, uid: string) =>
  callRpc(store, "ask_question", {
    p_session_id: SESSION,
    p_body: `Question number ${n} about answer structure and timing`,
  }, uid);

const askPreJoin = (n: number, uid: string) =>
  callRpc(store, "ask_prejoin_question", {
    p_session_id: SESSION,
    p_body: `Before I join, question ${n}: does this assume prior reading?`,
  }, uid);

describe("a participant is bounded at three questions a minute", () => {
  it("allows three and refuses the fourth", async () => {
    for (const n of [1, 2, 3]) {
      const r = await ask(n, ASKER);
      expect(r.error, `question ${n} should have been accepted`).toBeNull();
    }
    const fourth = await ask(4, ASKER);
    expect(fourth.error?.message).toBe("RATE_LIMITED");
  });

  /*
   * ⚠️  THE LIMIT IS PER PERSON, NOT PER CLASS. A shared bucket would let
   *     one spammer silence a whole cohort, which is a worse outcome than
   *     the spam.
   */
  it("does not spend one learner's budget on another", async () => {
    for (const n of [1, 2, 3]) await ask(n, ASKER);
    expect((await ask(4, ASKER)).error?.message).toBe("RATE_LIMITED");

    /* A second seat holder, unaffected. */
    push("session_participants", [
      { session_id: SESSION, user_id: PROSPECT, seat_status: "confirmed", attended: false },
    ]);
    const other = await ask(99, PROSPECT);
    expect(other.error).toBeNull();
  });

  it("refuses a duplicate before it reaches the limiter", async () => {
    const first = await ask(1, ASKER);
    expect(first.error).toBeNull();
    const same = await ask(1, ASKER);
    expect(same.error?.message).toBe("DUPLICATE_QUESTION");
  });
});

describe("a prospective learner is bounded at one question a minute", () => {
  it("allows one and refuses the second", async () => {
    const first = await askPreJoin(1, PROSPECT);
    expect(first.error, "the first pre-join question should be accepted").toBeNull();
    const second = await askPreJoin(2, PROSPECT);
    expect(second.error?.message).toBe("RATE_LIMITED");
  });
});

/**
 * ⚠️  THE NUMBERS ARE READ OUT OF THE MIGRATION, NOT RESTATED HERE.
 *
 *     Restating them would make this test agree with itself. The drift that
 *     nearly shipped was in the SQL — a behavioural test on the mock stays
 *     green while the database stops limiting anything at all.
 */
describe("the mock's limits match the migrations", () => {
  /** Latest definition wins: `create or replace` means the highest number. */
  function latestSqlLimits(): Map<string, [number, number]> {
    const dir = join(process.cwd(), "supabase", "migrations");
    const found = new Map<string, [number, number]>();
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      const sql = readFileSync(join(dir, file), "utf8");
      for (const m of sql.matchAll(
        /consume_rate_limit\(\s*'((?:session|prejoin)_question_(?:minute|day))'\s*,[^,]+,\s*(\d+)\s*,\s*(\d+)\s*\)/g
      )) {
        found.set(m[1]!, [Number(m[2]), Number(m[3])]);
      }
    }
    return found;
  }

  function mockLimits(): Map<string, [number, number]> {
    const rpc = readFileSync(
      join(process.cwd(), "src", "lib", "db", "mock", "rpc.ts"), "utf8"
    );
    const found = new Map<string, [number, number]>();
    for (const m of rpc.matchAll(
      /allowedByDbRateLimit\(\s*store\s*,\s*"((?:session|prejoin)_question_(?:minute|day))"\s*,[^,]+,\s*([\d_]+)\s*,\s*([\d_]+)\s*\)/g
    )) {
      found.set(m[1]!, [Number(m[2]!.replace(/_/g, "")), Number(m[3]!.replace(/_/g, ""))]);
    }
    return found;
  }

  const sql = latestSqlLimits();
  const mock = mockLimits();

  it("finds all four buckets in both places, so the scan is not vacuous", () => {
    const expected = [
      "session_question_minute", "session_question_day",
      "prejoin_question_minute", "prejoin_question_day",
    ];
    expect([...sql.keys()].sort(), `SQL buckets found: ${[...sql.keys()]}`).toEqual(expected.slice().sort());
    expect([...mock.keys()].sort(), `mock buckets found: ${[...mock.keys()]}`).toEqual(expected.slice().sort());
  });

  it("agrees on every limit and window", () => {
    for (const [bucket, pair] of sql) {
      expect(mock.get(bucket), `${bucket}: SQL says ${pair}, mock says ${mock.get(bucket)}`).toEqual(pair);
    }
  });

  /*
   * A sanity floor. If somebody "relaxes" a limit to 1000/minute the pair
   * above still agrees, and the feature stops bounding anything.
   */
  it("keeps the limits tight enough to mean something", () => {
    expect(sql.get("session_question_minute")![0]).toBeLessThanOrEqual(5);
    expect(sql.get("prejoin_question_minute")![0]).toBeLessThanOrEqual(2);
    expect(sql.get("session_question_day")![0]).toBeLessThanOrEqual(50);
    expect(sql.get("prejoin_question_day")![0]).toBeLessThanOrEqual(10);
  });
});
