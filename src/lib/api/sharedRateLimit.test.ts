/**
 * The two layers fail in OPPOSITE directions, and that is the design.
 *
 *   in-process   fails OPEN   — a 500 in a cheap filter would take the
 *                              whole endpoint down, which is a worse
 *                              outage than the abuse it prevents
 *   shared       fails CLOSED — the moment it cannot count is the moment an
 *                              attack is most likely
 *
 * Getting either direction backwards is silent: an open shared limiter
 * looks exactly like a working one until somebody brute-forces an OTP.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { MockStore } from "./../db/mock/store";
import { callRpc } from "./../db/mock/rpc";
import { consume } from "./rateLimit";
import { consumeBoth, consumeShared } from "./sharedRateLimit";

let store: MockStore;

beforeEach(() => {
  store = new MockStore();
});

const hit = (max: number, windowSeconds = 60, subject = "1.2.3.4") =>
  callRpc(store, "consume_rate_limit", {
    p_bucket: "recovery", p_subject: subject, p_max: max, p_window_seconds: windowSeconds,
  }, null);

describe("the shared counter", () => {
  it("allows up to the limit and refuses after", async () => {
    for (let i = 1; i <= 3; i++) {
      const r = await hit(3);
      expect((r.data as { allowed: boolean }).allowed, `attempt ${i}`).toBe(true);
    }
    expect((((await hit(3)).data) as { allowed: boolean }).allowed).toBe(false);
  });

  it("counts the refused attempt too", async () => {
    // ⚠️  Counting only ALLOWED attempts means somebody already over the
    //     limit stops accumulating evidence — a sustained attack then looks
    //     identical to one that stopped, and the window slides open again
    //     underneath it.
    for (let i = 0; i < 5; i++) await hit(2);
    expect(store.rows("rate_limit_hits")).toHaveLength(5);
  });

  it("keeps subjects apart, so one caller cannot lock out everyone", async () => {
    for (let i = 0; i < 3; i++) await hit(3, 60, "attacker");
    expect((((await hit(3, 60, "attacker")).data) as { allowed: boolean }).allowed).toBe(false);
    expect((((await hit(3, 60, "someone-else")).data) as { allowed: boolean }).allowed).toBe(true);
  });

  it("reports a retry-after inside the window", async () => {
    for (let i = 0; i < 3; i++) await hit(3, 120);
    const blocked = (await hit(3, 120)).data as { retry_after_seconds: number };

    expect(blocked.retry_after_seconds).toBeGreaterThan(0);
    expect(blocked.retry_after_seconds).toBeLessThanOrEqual(120);
  });

  it("ignores hits that have aged out of the window", async () => {
    for (let i = 0; i < 3; i++) await hit(3, 60);
    expect((((await hit(3, 60)).data) as { allowed: boolean }).allowed).toBe(false);

    // Age every recorded hit past the window.
    for (const row of store.rows("rate_limit_hits")) {
      row.created_at = new Date(Date.now() - 120_000).toISOString();
    }
    expect((((await hit(3, 60)).data) as { allowed: boolean }).allowed).toBe(true);
  });

  it("refuses a blank bucket or subject rather than counting it as one key", async () => {
    const blank = await callRpc(store, "consume_rate_limit", {
      p_bucket: "  ", p_subject: "x", p_max: 5, p_window_seconds: 60,
    }, null);
    expect(blank.error?.message).toBe("VALIDATION_FAILED");
  });

  it("prunes only rows older than a day", async () => {
    await hit(5);
    store.rows("rate_limit_hits").push(
      { id: 900, bucket: "auth", subject: "old", created_at: new Date(Date.now() - 2 * 86_400_000).toISOString() },
      { id: 901, bucket: "auth", subject: "recent", created_at: new Date(Date.now() - 3600_000).toISOString() }
    );

    const pruned = await callRpc(store, "prune_rate_limits", {}, null);
    expect(pruned.data).toBe(1);

    const remaining = store.rows("rate_limit_hits").map((h) => h.subject);
    // A day is far longer than the longest window, so nothing a live check
    // would still count can be removed.
    expect(remaining).toContain("recent");
    expect(remaining).not.toContain("old");
  });
});

describe("failure direction", () => {
  it("fails CLOSED when it cannot count", async () => {
    // The counter is injected rather than module-mocked. An earlier version
    // used `vi.doMock` + `resetModules`, which leaked into the next test and
    // passed in isolation while failing in the suite — a test for "fails
    // closed" that is itself order-dependent proves nothing.
    const verdict = await consumeShared("recovery", "1.2.3.4", () => {
      throw new Error("connection refused");
    });

    // ⚠️  Refused, and flagged as such. A limiter that opens under its own
    //     failure is worse than none, and this branch is reached precisely
    //     when something is wrong.
    expect(verdict.allowed).toBe(false);
    expect(verdict.failedClosed).toBe(true);
    expect(verdict.retryAfter).toBeGreaterThan(0);
  });

  it("allows when the counter allows, so it is not simply always-closed", async () => {
    // Without this, "fails closed" is indistinguishable from "refuses
    // everything" — which would also satisfy the test above.
    const verdict = await consumeShared("recovery", "1.2.3.4", async () => ({
      allowed: true, remaining: 4, retryAfterSeconds: 0,
    }));

    expect(verdict).toEqual({
      allowed: true, remaining: 4, retryAfter: 0, failedClosed: false,
    });
  });

  it("the in-process limiter fails OPEN, by contrast", () => {
    // The cheap filter must never be the thing that breaks a page.
    expect(() => consume("recovery", "someone")).not.toThrow();
  });

  it("the local layer short-circuits before the shared one is called", async () => {
    let called = false;
    const verdict = await consumeBoth("recovery", "blocked-locally", () => {
      called = true;
      return { allowed: false, retryAfter: 42 };
    }, async () => {
      throw new Error("the shared counter should not have been reached");
    });

    expect(called).toBe(true);
    expect(verdict.allowed).toBe(false);
    expect(verdict.retryAfter).toBe(42);
  });
});
