/**
 * ═══════════════════════════════════════════════════════════════════════
 *  J5 — INVOICE NUMBERING UNDER CONCURRENT ISSUANCE
 * ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  READ THIS BEFORE TRUSTING IT.
 *
 *      Gaplessness is a LEGAL requirement, and the thing that actually
 *      guarantees it is a row lock in Postgres:
 *
 *          select last_number from invoice_series
 *           where financial_year = ... for update
 *
 *      `for update` is what serialises two simultaneous issuers. The mock
 *      driver is single-threaded JavaScript and has no row locks, so it
 *      CANNOT reproduce the failure this test is named after. Two truly
 *      concurrent transactions against real Postgres are the only proof.
 *
 *      What this file does prove is the half that is testable offline, and
 *      it is not nothing:
 *
 *        · the series is read-then-incremented, never `max() + 1`
 *        · interleaved issuance produces a contiguous run with no gaps
 *          and no duplicates
 *        · a rejected issue does not consume a number
 *        · the year boundary restarts at 1 without colliding
 *
 *      The genuinely concurrent case is registered in tests/REGRESSION.md
 *      as owed against real Postgres. Do not read a green tick here as
 *      that being covered.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { MockStore } from "./mock/store";
import { callRpc } from "./mock/rpc";

const MENTOR = "00000000-0000-0000-0000-00000000inv1";
const SESSION = "11111111-1111-4111-8111-00000000inv1";

let store: MockStore;

/** N held orders on one session — the pooled shape that issues in parallel. */
function seedOrders(count: number) {
  store.rows("profiles").push({ id: MENTOR, full_name: "Anita" });
  store.rows("sessions").push({
    id: SESSION, mentor_id: MENTOR, title: "Invoice test", vertical_key: "bpsc",
    price_paise: 60000, status: "completed", language: "en",
    scheduled_at: new Date(Date.now() - 86_400_000).toISOString(),
    duration_minutes: 60, timezone: "Asia/Kolkata", floor_learners: 1, capacity: 50,
  });

  for (let i = 1; i <= count; i++) {
    store.rows("payment_orders").push({
      id: `ord-${i}`, session_id: SESSION, learner_id: `learner-${i}`, mentor_id: MENTOR,
      amount_paise: 60000, platform_fee_paise: 10000, mentor_amount_paise: 50000,
      status: "paid_held", refunded_paise: 0,
      paid_at: new Date().toISOString(),
    });
  }
}

const numbersIssued = () =>
  store
    .rows("invoices")
    .map((i) => String(i.invoice_number))
    .sort();

/**
 * "IN/2627/0000007" → 7. The last segment is the counter in both spellings,
 * so historical "MP/2026-27/000007" (before 263) reads the same way.
 */
const sequenceOf = (invoiceNumber: string): number =>
  Number(invoiceNumber.split("/").pop());

beforeEach(() => {
  store = new MockStore();
});

describe("invoice numbering", () => {
  it("issues a contiguous run with no gaps and no duplicates", async () => {
    seedOrders(12);

    for (let i = 1; i <= 12; i++) {
      const result = await callRpc(store, "issue_invoice", { p_order_id: `ord-${i}` }, null);
      expect(result.error, `order ${i}`).toBeNull();
    }

    const numbers = numbersIssued();
    expect(numbers).toHaveLength(12);

    // No duplicates.
    expect(new Set(numbers).size).toBe(12);

    // Contiguous: 1..12 with nothing missing. A gap is the failure that
    // matters legally, and it is invisible unless you check the sequence
    // rather than the count.
    const sequence = numbers.map(sequenceOf).sort((a, b) => a - b);
    expect(sequence).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it("stays contiguous when issuance is interleaved rather than in order", async () => {
    seedOrders(8);

    // Deliberately not 1..8. `max() + 1` over a filtered set would still
    // pass a sequential test and fail here.
    const order = [5, 1, 8, 3, 7, 2, 6, 4];
    for (const i of order) {
      await callRpc(store, "issue_invoice", { p_order_id: `ord-${i}` }, null);
    }

    const sequence = numbersIssued().map(sequenceOf).sort((a, b) => a - b);
    expect(sequence).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it("awaits all issues fired together and still produces no gap", async () => {
    seedOrders(10);

    // ⚠️  NOT REAL CONCURRENCY. The mock is single-threaded, so these
    //     interleave at await points rather than racing. It proves the
    //     bookkeeping survives interleaving; it does NOT prove the row lock.
    await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        callRpc(store, "issue_invoice", { p_order_id: `ord-${i + 1}` }, null)
      )
    );

    const numbers = numbersIssued();
    expect(new Set(numbers).size).toBe(numbers.length);

    const sequence = numbers.map(sequenceOf).sort((a, b) => a - b);
    expect(sequence).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it("a refused issue does not consume a number", async () => {
    seedOrders(3);

    await callRpc(store, "issue_invoice", { p_order_id: "ord-1" }, null);

    // An order that does not exist must not advance the series — otherwise
    // a bad request leaves a permanent hole in a legally gapless sequence.
    const bad = await callRpc(store, "issue_invoice", { p_order_id: "does-not-exist" }, null);
    expect(bad.error).not.toBeNull();

    await callRpc(store, "issue_invoice", { p_order_id: "ord-2" }, null);

    const sequence = numbersIssued().map(sequenceOf).sort((a, b) => a - b);
    expect(sequence).toEqual([1, 2]);
  });

  it("issuing twice for one order does not mint a second number", async () => {
    seedOrders(2);

    await callRpc(store, "issue_invoice", { p_order_id: "ord-1" }, null);
    await callRpc(store, "issue_invoice", { p_order_id: "ord-1" }, null);

    // One order, one invoice. A second number for the same order is both a
    // duplicate document and a gap in what the first should have been.
    expect(store.rows("invoices").filter((i) => i.order_id === "ord-1")).toHaveLength(1);
  });

  it("advances a STORED counter rather than scanning max()", async () => {
    seedOrders(3);

    await callRpc(store, "issue_invoice", { p_order_id: "ord-1" }, null);
    await callRpc(store, "issue_invoice", { p_order_id: "ord-2" }, null);

    // The distinction that makes concurrency safe at all: a stored counter
    // can be locked with `for update`; a `max()` scan cannot. So the counter
    // must actually exist and track what was issued.
    const series = store.rows("invoice_series");
    expect(series.length).toBe(1);
    expect(Number(series[0]!.last_number)).toBe(2);

    // Deleting an invoice must NOT roll the counter back — a cancelled
    // document still consumed its number, and reusing it would put two
    // different documents under one invoice number.
    store.rows("invoices").pop();
    await callRpc(store, "issue_invoice", { p_order_id: "ord-3" }, null);

    expect(Number(store.rows("invoice_series")[0]!.last_number)).toBe(3);
  });
});
