/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  A RETRY SWEEP TAKES WORK. IT DOES NOT MERELY LOOK AT IT.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 *  Migration 207. `payouts_due_for_retry()` was a plain SELECT — no lock, no
 *  state change — so two overlapping cron sweeps received the same payout and
 *  both submitted a gateway transfer for it. The mentor was paid twice.
 *
 *  ⚠️  WHAT THIS TEST CAN AND CANNOT PROVE.
 *
 *      It CANNOT prove the Postgres race is fixed: `for update skip locked`
 *      needs two real connections, and neither the mock (one thread) nor
 *      PGlite (one connection) has them. CLAUDE.md already records that
 *      limitation for every concurrency question in this repo.
 *
 *      What it CAN prove is the property the fix rests on, and the one that
 *      was actually missing: **a claimed payout is no longer claimable.** A
 *      second call returns it only if the claim changed no state, which is
 *      precisely the old behaviour. So this fails against the bug and passes
 *      against the fix, sequentially, with no concurrency required.
 *
 *      Said plainly rather than dressed up as a concurrency test. A test that
 *      claims more than it checks is worse than no test.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "@/lib/db/mock/rpc";
import { MockStore } from "@/lib/db/mock/store";

const MENTOR = "11111111-1111-1111-1111-111111111111";

/**
 * A store per test, `ephemeral` so nothing reaches the shared
 * `.vitest-mock-data` directory — the cross-talk trap `MockStore`'s own
 * header documents.
 */
let store: MockStore;
let seq = 0;

function seedFailedPayout(overrides: Record<string, unknown> = {}) {
  seq += 1;
  const row = {
    id: `payout-${seq}`,
    mentor_id: MENTOR,
    session_id: null,
    amount_paise: 50_000,
    status: "failed",
    attempts: 0,
    max_attempts: 3,
    failure_reason: "gateway timeout",
    next_retry_at: null,
    last_attempt_at: null,
    created_at: new Date(0).toISOString(),
    ...overrides,
  };
  store.rows("payouts").push(row);
  return row;
}

/** `callRpc` is async — an un-awaited call returns a Promise whose `.data` is
 *  undefined, which reads as "claimed nothing" while having claimed. */
async function claim(): Promise<Array<{ id: string; exhausted: boolean }>> {
  const result = await callRpc(store, "claim_payouts_for_retry", {}, null);
  return (result.data ?? []) as Array<{ id: string; exhausted: boolean }>;
}

describe("payout retry claiming (207)", () => {
  beforeEach(() => { store = new MockStore(false, true); });

  it("hands a due payout to the first sweep and not the second", async () => {
    const payout = seedFailedPayout();

    const first = await claim();
    expect(first.map((p) => p.id)).toContain(payout.id);

    /*
     * The assertion the old code could not satisfy. `payouts_due_for_retry`
     * left the row `failed`, so a second read returned it again — and the
     * caller submitted a second transfer for money already sent.
     */
    const second = await claim();
    expect(second.map((p) => p.id)).not.toContain(payout.id);
  });

  it("marks the claimed row processing, so the claim outlives the call", async () => {
    const payout = seedFailedPayout();
    await claim();
    const row = store.rows("payouts").find((p) => p.id === payout.id);
    expect(row?.status).toBe("processing");
    expect(row?.last_attempt_at).toBeTruthy();
  });

  it("does not touch attempts — record_payout_failure owns that counter", async () => {
    // Incrementing on claim as well would double-count and halve the retry
    // budget, turning three attempts into one and a half.
    const payout = seedFailedPayout({ attempts: 1 });
    await claim();
    expect(store.rows("payouts").find((p) => p.id === payout.id)?.attempts).toBe(1);
  });

  it("leaves a scheduled payout alone until its backoff has elapsed", async () => {
    const payout = seedFailedPayout({
      next_retry_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    });
    expect((await claim()).map((p) => p.id)).not.toContain(payout.id);
  });

  it("reclaims a payout stranded in processing by a crashed sweep", async () => {
    // Without this, a sweep that dies between claiming and submitting leaves
    // the row `processing` forever with nothing scheduled to look at it, and
    // a mentor is simply never paid.
    const stale = seedFailedPayout({
      status: "processing",
      last_attempt_at: new Date(Date.now() - 20 * 60 * 1000).toISOString(),
    });
    expect((await claim()).map((p) => p.id)).toContain(stale.id);
  });

  it("does not reclaim a payout claimed moments ago", async () => {
    const fresh = seedFailedPayout({
      status: "processing",
      last_attempt_at: new Date(Date.now() - 60 * 1000).toISOString(),
    });
    expect((await claim()).map((p) => p.id)).not.toContain(fresh.id);
  });

  it("reports an exhausted payout without claiming it", async () => {
    const spent = seedFailedPayout({ attempts: 3, max_attempts: 3 });

    expect((await claim()).find((p) => p.id === spent.id)?.exhausted).toBe(true);

    /*
     * Reported EVERY time, deliberately. It is never submitted to the
     * gateway, so there is no race to protect against, and hiding it from the
     * second sweep would under-report the admin queue — the one thing
     * `payouts_due_for_retry` got right and must not be lost.
     */
    expect((await claim()).find((p) => p.id === spent.id)?.exhausted).toBe(true);
    expect(store.rows("payouts").find((p) => p.id === spent.id)?.status).toBe("failed");
  });

  it("skips a payout whose account is on hold", async () => {
    const payout = seedFailedPayout();
    store.rows("payout_accounts").push({ user_id: MENTOR, payouts_held: true });
    expect((await claim()).map((p) => p.id)).not.toContain(payout.id);
  });
});
