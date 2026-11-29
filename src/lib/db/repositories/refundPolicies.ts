/**
 * Refund policy tiers (migration 022).
 *
 * ⚠️  ONE RULE IS NOT REPRESENTED HERE, ON PURPOSE.
 *
 *     "If the session did not happen the money goes back" is not a method
 *     on this repository and cannot be switched off through it. It is a
 *     CHECK constraint on `refund_policies.non_delivery_bps` and the first
 *     branch of `compute_refund`. There is deliberately no way to reach it
 *     from application code, because the moment there is, someone will.
 *
 * Everything below is the learner-initiated side, which IS configurable.
 */
import type {
  OrderRefundPolicyRow, RefundPolicyRow, RefundPolicySettingsRow,
  SessionRefundPolicyRow, UserPolicyOverrideRow,
} from "../rows";
import type {
  OrderRefundPolicy, RefundPolicy, RefundQuote, RefundSituation,
  RefundTier, UserPolicyOverride,
} from "../types";
import { asRow, asRows, assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

const toPolicy = (r: RefundPolicyRow): RefundPolicy => ({
  id: r.id,
  tier: r.tier,
  label: r.label,
  description: r.description,
  farHours: r.far_hours,
  nearHours: r.near_hours,
  refundBpsFar: r.refund_bps_far,
  refundBpsMid: r.refund_bps_mid,
  refundBpsNear: r.refund_bps_near,
  refundBpsNoShow: r.refund_bps_no_show,
  // Always 10000. Carried through so a UI can state the guarantee from
  // data rather than from a hardcoded sentence.
  nonDeliveryBps: r.non_delivery_bps,
  version: r.version,
  effectiveFrom: r.effective_from,
});

export function refundPoliciesRepo(client: ClientGetter) {
  return {
    /** Every tier currently in force, for the selector and the checkout. */
    async tiers(): Promise<RefundPolicy[]> {
      const sb = await client();
      const { data } = await sb
        .from("refund_policies")
        .select("*")
        .is("effective_to", null)
        .order("refund_bps_far", { ascending: false });
      return asRows<RefundPolicyRow>(data).map(toPolicy);
    },

    async settings(): Promise<{ defaultTier: RefundTier; allowedTiers: RefundTier[] }> {
      const sb = await client();
      const { data } = await sb.from("refund_policy_settings").select("*").maybeSingle();
      const row = asRow<RefundPolicySettingsRow>(data);
      return {
        defaultTier: (row?.default_tier ?? "standard") as RefundTier,
        allowedTiers: (row?.allowed_tiers ?? ["flexible"]) as RefundTier[],
      };
    },

    /** Global allowed tiers narrowed by any per-user override. Never widened. */
    async allowedTiersFor(userId: string): Promise<RefundTier[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("allowed_tiers_for", { p_user_id: userId });
      if (error) return [];
      return (Array.isArray(data) ? data : []) as RefundTier[];
    },

    async overrideFor(userId: string): Promise<UserPolicyOverride | null> {
      const sb = await client();
      const { data } = await sb
        .from("user_policy_overrides").select("*").eq("user_id", userId).maybeSingle();
      const row = asRow<UserPolicyOverrideRow>(data);
      return row
        ? {
            userId: row.user_id,
            allowedTiers: row.allowed_tiers as RefundTier[],
            reason: row.reason,
            createdAt: row.created_at,
          }
        : null;
    },

    /** What a session is currently sold under. Null when unset or free. */
    async forSession(sessionId: string): Promise<{ tier: RefundTier; policyId: string } | null> {
      const sb = await client();
      const { data } = await sb
        .from("session_refund_policy").select("*").eq("session_id", sessionId).maybeSingle();
      const row = asRow<SessionRefundPolicyRow>(data);
      return row ? { tier: row.tier as RefundTier, policyId: row.policy_id } : null;
    },

    /** What a LEARNER agreed to. Immutable once written. */
    async forOrder(orderId: string): Promise<OrderRefundPolicy | null> {
      const sb = await client();
      const { data } = await sb
        .from("order_refund_policy").select("*").eq("order_id", orderId).maybeSingle();
      const row = asRow<OrderRefundPolicyRow>(data);
      return row
        ? {
            orderId: row.order_id,
            tier: row.tier as RefundTier,
            policyId: row.policy_id,
            acknowledgedAt: row.acknowledged_at,
          }
        : null;
    },

    // ── Mutations ───────────────────────────────────────────────────────
    async setForSession(sessionId: string, tier: RefundTier): Promise<{ policyId: string }> {
      const sb = await client();
      const { data, error } = await sb.rpc("set_session_refund_policy", {
        p_session_id: sessionId, p_tier: tier,
      });
      assertOk(error);
      return { policyId: ((data ?? {}) as { policy_id?: string }).policy_id ?? "" };
    },

    /** Called at checkout. Idempotent — a retry must not raise. */
    async freezeForOrder(orderId: string): Promise<{ tier: RefundTier | null; created: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("freeze_order_refund_policy", {
        p_order_id: orderId,
      });
      assertOk(error);
      const r = (data ?? {}) as { tier?: string; created?: boolean };
      return { tier: (r.tier ?? null) as RefundTier | null, created: r.created === true };
    },

    /**
     * How much comes back, and why.
     *
     * The withdrawal screen must show this BEFORE the confirm button —
     * computed, not described in prose. A learner reading "a partial
     * refund may apply" has been told nothing.
     */
    async quote(orderId: string, situation: RefundSituation): Promise<RefundQuote> {
      const sb = await client();
      const { data, error } = await sb.rpc("compute_refund", {
        p_order_id: orderId, p_situation: situation,
      });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      return {
        refundPaise: Number(r.refund_paise ?? 0),
        refundBps: Number(r.refund_bps ?? 0),
        reasonCode: String(r.reason_code ?? "policy_withdrawal") as RefundQuote["reasonCode"],
        tierConsulted: r.tier_consulted === true,
        tier: (r.tier as RefundTier | undefined) ?? null,
        band: (r.band as string | undefined) ?? null,
        basis: String(r.basis ?? ""),
        milestonesTotal: r.milestones_total == null ? null : Number(r.milestones_total),
        milestonesDelivered: r.milestones_delivered == null ? null : Number(r.milestones_delivered),
        roomPaise: r.room_paise == null ? null : Number(r.room_paise),
        alreadyRefundedPaise: r.already_refunded_paise == null ? null : Number(r.already_refunded_paise),
      };
    },

    async setOverride(userId: string, tiers: RefundTier[], reason: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("admin_set_policy_override", {
        p_user_id: userId, p_tiers: tiers, p_reason: reason,
      });
      assertOk(error);
    },
  };
}

export type RefundPoliciesRepo = ReturnType<typeof refundPoliciesRepo>;
