/**
 * ═══════════════════════════════════════════════════════════════════════
 *  CONFIGURABLE PLATFORM COMMISSION (migration 134)
 * ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  TWO HARNESS BUGS MADE THIS ENTIRE FILE VACUOUS. Worth recording,
 *      because the failure mode was silent in the way that matters: the
 *      suite was RED, but for a reason that looked like a missing seed
 *      rather than an untested money path.
 *
 *      1. `new MockStore()` IS EMPTY. It has no feature flags and no
 *         `platform_fee_rules`, so `enableCommission()` threw
 *         "enablePlatformFee seed missing" in `beforeEach` and all seven
 *         tests died before asserting anything. The fee engine — the
 *         product's only revenue mechanism — had zero passing coverage.
 *         `seededStore()` is the seeded, disk-free store that exists for
 *         exactly this.
 *
 *      2. `callRpc` IS ASYNC. `quote()` read `.data` straight off the
 *         returned Promise, which is `undefined` at runtime and three of
 *         the repository's ten type errors at compile time. Every call
 *         site now awaits.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./mock/rpc";
import { seededStore, type MockStore, type Row } from "./mock/store";

const MENTOR = "00000000-0000-4000-8000-00000000c001";
const LEARNER = "00000000-0000-4000-8000-00000000c002";
const SERIES = "00000000-0000-4000-8000-00000000c003";
const SESSION = "00000000-0000-4000-8000-00000000c004";

let store: MockStore;

function enableCommission(): void {
  const flag = store.rows("feature_flags").find((row) => row.key === "enablePlatformFee");
  if (!flag) throw new Error("enablePlatformFee seed missing");
  flag.rollout = "all";
  flag.enabled = true;
  flag.mentor_enabled = true;
}

function seedSession(overrides: Row = {}): void {
  store.rows("profiles").push(
    { id: MENTOR, full_name: "Commission Mentor" } satisfies Row,
    { id: LEARNER, full_name: "Commission Learner" } satisfies Row,
  );
  store.rows("sessions").push({
    id: SESSION,
    mentor_id: MENTOR,
    title: "Commission test",
    vertical_key: "general",
    price_paise: 49900,
    status: "scheduled",
    language: "en",
    scheduled_at: new Date(Date.now() + 86_400_000).toISOString(),
    duration_minutes: 60,
    timezone: "Asia/Kolkata",
    floor_learners: 1,
    capacity: 20,
    ...overrides,
  } satisfies Row);
}

const quote = async (amountPaise: number | null = null) =>
  (await callRpc(store, "platform_fee_quote_for_session", {
    p_session_id: SESSION,
    p_amount_paise: amountPaise,
  }, LEARNER)).data as {
    fee_bps: number;
    rule_name: string;
    source: string;
  };

beforeEach(() => {
  store = seededStore();
  enableCommission();
});

describe("configurable platform commission", () => {
  it("uses 5% below Rs 500 and treats Rs 500 as the exclusive boundary", async () => {
    seedSession();
    expect((await quote()).fee_bps).toBe(500);
    expect((await quote()).rule_name).toContain("Low-ticket");

    store.rows("sessions").find((row) => row.id === SESSION)!.price_paise = 50_000;
    expect((await quote()).fee_bps).toBe(0);
    expect((await quote()).source).toBe("base_rate");
  });

  it("does not reclassify a higher-priced session as low-ticket because a late-join residual is below Rs 500", async () => {
    seedSession({ price_paise: 100_000 });
    expect((await quote(40_000)).fee_bps).toBe(0);
    expect((await quote(40_000)).source).toBe("base_rate");
  });

  it("uses 20%, 10%, then 5% for a series with four or more classes", async () => {
    store.rows("session_series").push({
      id: SERIES,
      mentor_id: MENTOR,
      title: "Four-part series",
      cadence: "weekly",
      occurrences: 4,
    } satisfies Row);
    seedSession({ series_id: SERIES, series_index: 1, price_paise: 90_000 });

    expect((await quote()).fee_bps).toBe(2000);
    store.rows("sessions").find((row) => row.id === SESSION)!.series_index = 2;
    expect((await quote()).fee_bps).toBe(1000);
    store.rows("sessions").find((row) => row.id === SESSION)!.series_index = 3;
    expect((await quote()).fee_bps).toBe(500);
    store.rows("sessions").find((row) => row.id === SESSION)!.series_index = 4;
    expect((await quote()).fee_bps).toBe(500);
  });

  it("uses the 30% mentor-risk override ahead of recurring and low-ticket rules", async () => {
    store.rows("session_series").push({
      id: SERIES, mentor_id: MENTOR, title: "Series", cadence: "weekly", occurrences: 4,
    } satisfies Row);
    seedSession({ series_id: SERIES, series_index: 1, price_paise: 49_900 });
    store.rows("sessions").push({
      id: "00000000-0000-4000-8000-00000000c005",
      mentor_id: MENTOR,
      title: "Earlier no-show",
      vertical_key: "general",
      status: "mentor_no_show",
      scheduled_at: new Date(Date.now() - 86_400_000).toISOString(),
    } satisfies Row);

    expect((await quote()).fee_bps).toBe(3000);
    expect((await quote()).rule_name).toContain("Prior mentor");
  });

  it("honours a higher-priority mentor-specific rule without a deploy", async () => {
    seedSession({ price_paise: 90_000 });
    store.rows("platform_fee_rules").push({
      id: "00000000-0000-4000-8000-00000000c006",
      name: "Strategic mentor rate",
      priority: 900,
      enabled: true,
      fee_bps: 1200,
      session_id: null,
      mentor_id: MENTOR,
      vertical_key: null,
      min_amount_paise: null,
      max_amount_paise: null,
      min_series_index: null,
      max_series_index: null,
      min_series_occurrences: null,
      max_series_occurrences: null,
      mentor_incident_kind: null,
      min_mentor_incidents: null,
      incident_lookback_days: null,
      effective_from: new Date(Date.now() - 1_000).toISOString(),
      effective_to: null,
      note: "Negotiated rate",
      set_by: null,
      created_at: new Date(Date.now() - 1_000).toISOString(),
    } satisfies Row);

    expect((await quote()).fee_bps).toBe(1200);
    expect((await quote()).rule_name).toBe("Strategic mentor rate");
  });

  it("supports a mentor-level feature-flag override", async () => {
    seedSession({ price_paise: 49_900 });
    store.rows("feature_flag_user_overrides").push({
      flag_key: "enablePlatformFee",
      user_id: MENTOR,
      enabled: false,
      reason: "Commercial pilot",
      updated_by: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    } satisfies Row);

    expect((await quote()).fee_bps).toBe(0);
    expect((await quote()).source).toBe("feature_flag");
  });

  it("does not trust a caller-supplied fee when creating an order", async () => {
    seedSession({ price_paise: 49_900 });
    store.rows("session_participants").push({
      session_id: SESSION, user_id: LEARNER, seat_status: "reserved", attended: false,
    } satisfies Row);

    const result = await callRpc(store, "create_payment_order", {
      p_session_id: SESSION,
      // Old clients can still send this during rollout; the DB/mock must ignore it.
      p_platform_fee_bps: 3000,
    }, LEARNER);
    expect(result.error).toBeNull();
    const data = result.data as { platform_fee_bps: number; platform_fee_paise: number };
    expect(data.platform_fee_bps).toBe(500);
    expect(data.platform_fee_paise).toBe(Math.floor(49_900 * 0.05));
  });
});
