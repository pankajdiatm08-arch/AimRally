/**
 * 119 — you pay for the parts you are actually buying.
 *
 * 043 admitted a learner after a class started and charged them the whole
 * session price, saying so in its own header ("NO NEW PRICING LOGIC"). 029 had
 * already built per-chapter pricing with a snapshotted quote — and half of it
 * was dead: nothing ever wrote `order_chapters`, and `create_payment_order`
 * read `sessions.price_paise` and nothing else, so a learner could be quoted
 * for two chapters and charged for five.
 *
 * The arithmetic here is a SUM of existing integer-paise chapter prices over
 * the chapters that have not ended. Nothing is divided, so nothing rounds.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./mock/rpc";
import { MockStore, type Row } from "./mock/store";

const MENTOR = "00000000-0000-0000-0000-00000000mm01";
const LEARNER = "00000000-0000-0000-0000-00000000ll01";
const SERIES = "55555555-5555-4555-8555-000000000001";
const SESSION = "11111111-1111-4111-8111-000000000001";
const SIBLING = "11111111-1111-4111-8111-000000000002";
const CH1 = "cccc0001-cccc-4ccc-8ccc-000000000001";
const CH2 = "cccc0001-cccc-4ccc-8ccc-000000000002";
const CH3 = "cccc0001-cccc-4ccc-8ccc-000000000003";
const WINDOW = "dddd0001-dddd-4ddd-8ddd-000000000001";

let store: MockStore;

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
const minutesAhead = (n: number) => new Date(Date.now() + n * 60_000).toISOString();

/**
 * A three-part class that began 70 minutes ago: chapter 1 (0–30) is over,
 * chapter 2 (30–60) is over, chapter 3 (60–90) is running now.
 */
function seed(opts: { startedMinutesAgo?: number; withWindow?: boolean; withChapters?: boolean } = {}): void {
  const started = opts.startedMinutesAgo ?? 70;
  store = new MockStore();
  store.rows("profiles").push(
    { id: MENTOR, full_name: "Anita Qualifier" },
    { id: LEARNER, full_name: "Ravi Learner" }
  );
  // Ships OFF (043) — this whole path is behind it, so the fixture opts in and
  // one case below switches it back off deliberately.
  const lateJoin = store.rows("feature_flags").find((f) => f.key === "enableLateJoinRequests");
  if (lateJoin) lateJoin.enabled = true;
  else store.rows("feature_flags").push({ key: "enableLateJoinRequests", enabled: true } satisfies Row);
  // Milestones are only for a class that runs more than once (119's trigger),
  // so the fixture is a real two-occurrence series.
  store.rows("session_series").push({ id: SERIES, mentor_id: MENTOR, title: "BPSC evenings", cadence: "weekly" });
  store.rows("sessions").push(
    {
      id: SESSION, mentor_id: MENTOR, title: "BPSC evenings — part 1", vertical_key: "bpsc",
      price_paise: 90000, status: "live", language: "en",
      scheduled_at: minutesAgo(started), duration_minutes: 90, timezone: "Asia/Kolkata",
      floor_learners: 1, capacity: 10, series_id: SERIES, series_index: 1,
    },
    {
      id: SIBLING, mentor_id: MENTOR, title: "BPSC evenings — part 2", vertical_key: "bpsc",
      price_paise: 90000, status: "scheduled", language: "en",
      scheduled_at: minutesAhead(10_000), duration_minutes: 90, timezone: "Asia/Kolkata",
      floor_learners: 1, capacity: 10, series_id: SERIES, series_index: 2,
    }
  );
  if (opts.withChapters !== false) {
    store.rows("session_chapters").push(
      { id: CH1, session_id: SESSION, title: "Polity", sort_order: 1, price_paise: 30000, duration_minutes: 30 },
      { id: CH2, session_id: SESSION, title: "Economy", sort_order: 2, price_paise: 30000, duration_minutes: 30 },
      { id: CH3, session_id: SESSION, title: "Geography", sort_order: 3, price_paise: 30000, duration_minutes: 30 }
    );
  }
  if (opts.withWindow !== false) {
    store.rows("session_join_windows").push({
      id: WINDOW, session_id: SESSION, mode: "manual",
      opens_at: minutesAgo(started + 10), closes_at: minutesAhead(60),
      created_by: MENTOR, created_at: minutesAgo(started), updated_at: minutesAgo(started),
    });
  }
}

const rpc = (name: string, params: Record<string, unknown>, uid: string | null = LEARNER) =>
  callRpc(store, name, params, uid);

const takeSeat = () => store.rows("session_participants").push(
  { session_id: SESSION, user_id: LEARNER, seat_status: "reserved", attended: false } satisfies Row
);

beforeEach(() => seed());

describe("what is still left to buy", () => {
  it("counts only the chapters that have not ended — including the one running now", async () => {
    const result = await rpc("remaining_chapter_quote", { p_session_id: SESSION });
    const data = result.data as { amount_paise: number; chapters: number; titles: string[] };

    // Two chapters are over; Geography is mid-flight and is still sold.
    // Arriving ten minutes into a chapter and being told you may only buy the
    // NEXT one is worse for everybody than selling it.
    expect(data.chapters).toBe(1);
    expect(data.amount_paise).toBe(30000);
    expect(data.titles).toEqual(["Geography"]);
  });

  it("is the whole class before it starts", async () => {
    seed({ startedMinutesAgo: -30 }); // starts in 30 minutes
    const data = (await rpc("remaining_chapter_quote", { p_session_id: SESSION })).data as
      { amount_paise: number; chapters: number };

    expect(data.chapters).toBe(3);
    expect(data.amount_paise).toBe(90000);
  });
});

describe("quoting the remainder", () => {
  it("freezes the amount as this learner's quote", async () => {
    const result = await rpc("quote_remaining_chapters", { p_session_id: SESSION });
    expect(result.error).toBeNull();

    const quote = store.rows("chapter_join_requests")[0]!;
    expect(quote.amount_paise).toBe(30000);
    expect(quote.status).toBe("quoted");
    expect(store.rows("chapter_request_items")).toHaveLength(1);
  });

  it("needs the mentor's window open once the class has started", async () => {
    seed({ withWindow: false });
    expect((await rpc("quote_remaining_chapters", { p_session_id: SESSION })).error?.message)
      .toBe("JOIN_WINDOW_CLOSED");
  });

  it("needs NO window before the class starts — choosing your parts is an ordinary purchase", async () => {
    seed({ startedMinutesAgo: -30, withWindow: false });
    expect((await rpc("quote_remaining_chapters", { p_session_id: SESSION })).error).toBeNull();
  });

  it("says NO_CHAPTERS on a class with no milestones, so the caller can fall back to the full price", async () => {
    seed({ withChapters: false });
    expect((await rpc("quote_remaining_chapters", { p_session_id: SESSION })).error?.message)
      .toBe("NO_CHAPTERS");
  });

  it("says NOTHING_REMAINING once every chapter has ended", async () => {
    seed({ startedMinutesAgo: 200 });
    expect((await rpc("quote_remaining_chapters", { p_session_id: SESSION })).error?.message)
      .toBe("NOTHING_REMAINING");
  });

  it("is refused when the feature is switched off", async () => {
    const flag = store.rows("feature_flags").find((f) => f.key === "enableLateJoinRequests");
    if (flag) flag.enabled = false;
    expect((await rpc("quote_remaining_chapters", { p_session_id: SESSION })).error?.message)
      .toBe("FEATURE_DISABLED");
  });
});

describe("the order costs what the quote says", () => {
  it("charges the quote, not the session price, and records what was bought", async () => {
    takeSeat();
    await rpc("quote_remaining_chapters", { p_session_id: SESSION });

    const order = await rpc("create_payment_order", { p_session_id: SESSION, p_platform_fee_bps: 0 });
    const data = order.data as { order_id: string; amount_paise: number };

    // One chapter left at ₹300, not the ₹900 whole-session price.
    expect(data.amount_paise).toBe(30000);

    const row = store.rows("payment_orders").find((o) => o.id === data.order_id)!;
    expect(row.amount_paise).toBe(30000);
    expect(row.mentor_amount_paise).toBe(30000);

    // `order_chapters` is the table 029 declared and nothing ever filled. A
    // refund or a receipt has to be able to say WHAT was bought.
    const bought = store.rows("order_chapters").filter((c) => c.order_id === data.order_id);
    expect(bought.map((c) => c.chapter_id)).toEqual([CH3]);
    expect(store.rows("chapter_join_requests")[0]!.order_id).toBe(data.order_id);
  });

  it("uses the SNAPSHOT even after the remaining set has shrunk", async () => {
    takeSeat();
    await rpc("quote_remaining_chapters", { p_session_id: SESSION });
    // The mentor reprices mid-class. The learner pays what they were quoted.
    store.rows("session_chapters").find((c) => c.id === CH3)!.price_paise = 99999;

    const order = await rpc("create_payment_order", { p_session_id: SESSION, p_platform_fee_bps: 0 });
    expect((order.data as { amount_paise: number }).amount_paise).toBe(30000);
  });

  it("falls back to the whole-session price with no quote — 043's behaviour, unchanged", async () => {
    seed({ withChapters: false });
    takeSeat();
    const order = await rpc("create_payment_order", { p_session_id: SESSION, p_platform_fee_bps: 0 });
    expect((order.data as { amount_paise: number }).amount_paise).toBe(90000);
  });

  it("lets a live class be paid for ONLY through an open window", async () => {
    seed({ withWindow: false });
    takeSeat();
    expect((await rpc("create_payment_order", { p_session_id: SESSION })).error?.message)
      .toBe("SESSION_CLOSED");
  });

  it("ignores a caller-supplied platform fee when the commission flag is off", async () => {
    takeSeat();
    await rpc("quote_remaining_chapters", { p_session_id: SESSION });
    const order = await rpc("create_payment_order", { p_session_id: SESSION, p_platform_fee_bps: 1000 });
    const data = order.data as { order_id: string; platform_fee_paise: number; platform_fee_bps: number };

    // Commission is DB-authoritative. The feature ships off in this fixture,
    // so an old or hostile client cannot force either 10% or any other rate.
    expect(data.platform_fee_bps).toBe(0);
    expect(data.platform_fee_paise).toBe(0);
    const row = store.rows("payment_orders").find((o) => o.id === data.order_id)!;
    expect(row.mentor_amount_paise).toBe(30000);
  });

  it("stays idempotent — asking twice returns the same order", async () => {
    takeSeat();
    await rpc("quote_remaining_chapters", { p_session_id: SESSION });
    const first = (await rpc("create_payment_order", { p_session_id: SESSION })).data as { order_id: string };
    const second = (await rpc("create_payment_order", { p_session_id: SESSION })).data as
      { order_id: string; created: boolean };

    expect(second.order_id).toBe(first.order_id);
    expect(second.created).toBe(false);
    expect(store.rows("payment_orders")).toHaveLength(1);
  });

  it("refuses when nothing left costs anything, rather than creating a zero order", async () => {
    // `payment_orders.amount_paise` is `check (> 0)`, so this has to be caught
    // before the insert — and the check belongs on the AMOUNT, since a paid
    // session can have a free chapter as its only remaining part.
    for (const c of store.rows("session_chapters")) c.price_paise = 0;
    takeSeat();
    await rpc("quote_remaining_chapters", { p_session_id: SESSION });

    expect((await rpc("create_payment_order", { p_session_id: SESSION })).error?.message)
      .toBe("CONFLICT: there is nothing left to pay for");
  });
});

describe("a quote becomes paid when the money does", () => {
  it("flips to paid on capture, not on order creation", async () => {
    takeSeat();
    await rpc("quote_remaining_chapters", { p_session_id: SESSION });
    const order = (await rpc("create_payment_order", { p_session_id: SESSION })).data as { order_id: string };

    // Still only quoted: an order is an intention, not a payment.
    expect(store.rows("chapter_join_requests")[0]!.status).toBe("quoted");

    store.rows("payment_orders").find((o) => o.id === order.order_id)!.gateway_order_id = "order_mock1";
    // The payment id arrives inside the webhook payload, the way the gateway
    // actually sends it — not as a parameter of its own.
    const captured = await callRpc(store, "record_payment_event", {
      p_external_event_id: "evt_1", p_gateway_order_id: "order_mock1",
      p_event_type: "payment.captured", p_amount_paise: 30000,
      p_signature_valid: true,
      p_payload: { payload: { payment: { entity: { id: "pay_mock1" } } } },
    }, null);
    expect(captured.error).toBeNull();

    expect(store.rows("chapter_join_requests")[0]!.status).toBe("paid");
  });
});
