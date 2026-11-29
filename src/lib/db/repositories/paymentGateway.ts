/**
 * 285 — which payment provider opens new checkouts, and the zero-money
 * checks that must pass before an admin may choose one.
 *
 * ⚠️  NO KEY EVER PASSES THROUGH HERE. Provider keys stay in environment
 *     variables (rule 9); the database holds a provider NAME, who chose it,
 *     and pass/fail records of checks the server ran. That is why the
 *     check recorder is service-role only: the server ran the check, so a
 *     browser cannot claim one passed.
 */
import type { PaymentGatewayCheck, PaymentGatewaySettings } from "../types";
import { asRow, asRows, assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

type SettingsRow = { active_gateway: string | null; updated_by: string | null; updated_at: string | null };
type CheckRow = {
  id: string; gateway: string; mode: string | null; passed: boolean;
  detail: string; checked_by: string; checked_at: string;
};

const toCheck = (r: CheckRow): PaymentGatewayCheck => ({
  id: r.id,
  gateway: r.gateway,
  mode: r.mode === "test" || r.mode === "live" ? r.mode : null,
  passed: r.passed === true,
  detail: r.detail,
  checkedBy: r.checked_by,
  checkedAt: r.checked_at,
});

export function paymentGatewayRepo(client: ClientGetter) {
  return {
    /**
     * The active-provider setting.
     *
     * ⚠️  THROWS ON A FAILED READ, and the caller refuses checkout (rule 7):
     *     an unreadable setting is never read as "follow the env var", which
     *     would route money through a provider the admin moved away from.
     *     A missing ROW is different — the migration seeds it, so its absence
     *     means no override was ever made — and reads as `null`.
     */
    async settings(): Promise<PaymentGatewaySettings> {
      const sb = await client();
      const { data, error } = await sb.from("payment_gateway_settings")
        .select("active_gateway, updated_by, updated_at").eq("id", true).maybeSingle();
      assertOk(error);
      const row = asRow<SettingsRow>(data);
      return {
        activeGateway: row?.active_gateway ? String(row.active_gateway) : null,
        updatedBy: row?.updated_by ?? null,
        updatedAt: row?.updated_at ?? null,
      };
    },

    /** Platform scope, a reason, a recent passing check, an audit row — all enforced in Postgres. */
    async setActive(gateway: string | null, reason: string): Promise<PaymentGatewaySettings> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_set_active_payment_gateway", {
        p_gateway: gateway, p_reason: reason,
      });
      assertOk(error);
      const v = (data as { activeGateway?: unknown } | null)?.activeGateway;
      return { activeGateway: typeof v === "string" && v ? v : null, updatedBy: null, updatedAt: null };
    },

    /** The newest check per provider. Admin-readable only (RLS). */
    async latestChecks(): Promise<Record<string, PaymentGatewayCheck>> {
      const sb = await client();
      const { data, error } = await sb.from("payment_gateway_checks")
        // `seq`, not `checked_at`: two checks in one transaction share a
        // timestamp, and "newest" must not be a coin toss between pass and fail.
        .select("*").order("seq", { ascending: false }).limit(200);
      assertOk(error);
      const latest: Record<string, PaymentGatewayCheck> = {};
      for (const row of asRows<CheckRow>(data)) {
        if (!latest[row.gateway]) latest[row.gateway] = toCheck(row);
      }
      return latest;
    },

    /** SERVICE ROLE ONLY: the server ran the check and records what happened. */
    async recordCheck(input: {
      actorId: string; gateway: string; mode: "test" | "live" | null; passed: boolean; detail: string;
    }): Promise<{ id: string }> {
      const sb = await client();
      const { data, error } = await sb.rpc("record_payment_gateway_check", {
        p_actor: input.actorId, p_gateway: input.gateway, p_mode: input.mode,
        p_passed: input.passed, p_detail: input.detail.slice(0, 500),
      });
      assertOk(error);
      return { id: String((data as { id?: unknown } | null)?.id ?? "") };
    },
  };
}
export type PaymentGatewayRepo = ReturnType<typeof paymentGatewayRepo>;
