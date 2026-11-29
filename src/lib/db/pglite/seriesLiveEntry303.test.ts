import { describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

const service: SessionContext = { role: "service_role", userId: null };
const BOOT_MS = 300_000;

describe("303 — stable series live entry", () => {
  it("registers a connected delivery child that is off by default", async () => {
    const { rows } = await withSession(service, async (sql) => {
      await sql.exec("reset role");
      return sql.query<{
        rollout: string;
        enabled: boolean;
        learner_enabled: boolean | null;
        mentor_enabled: boolean | null;
        anonymous_enabled: boolean | null;
        is_guardrail: boolean;
        is_connected: boolean;
        parent_key: string | null;
        category: string;
        risk_level: string;
        lifecycle: string;
      }>(`
        select rollout, enabled, learner_enabled, mentor_enabled, anonymous_enabled,
               is_guardrail, is_connected, parent_key, category, risk_level, lifecycle
          from public.feature_flags
         where key = 'enableSeriesLiveEntry'
      `);
    });

    expect(rows).toEqual([{
      rollout: "none",
      enabled: false,
      learner_enabled: null,
      mentor_enabled: null,
      anonymous_enabled: false,
      is_guardrail: false,
      is_connected: true,
      parent_key: "enableSeries",
      category: "delivery",
      risk_level: "low",
      lifecycle: "beta",
    }]);
  }, BOOT_MS);
});
