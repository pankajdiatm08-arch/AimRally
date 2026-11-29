/**
 * Chargebacks, recovery, payout retries, tax and reconciliation.
 *
 * Everything the money layer needs that is not a payment. Four rules from
 * migrations 020 and 021 live behind these calls:
 *
 *   · A chargeback AFTER release opens a recovery case and holds the
 *     mentor's payouts. It is never silently absorbed.
 *   · A failed payout stays attributable to its mentor and reappears in
 *     `payoutsDueForRetry`, including once retries are exhausted — an
 *     exhausted payout belongs in the admin queue, not in oblivion.
 *   · Tax values come from `tax_rates`, never from a literal.
 *     `src/lib/payments/tax.test.ts` fails the build if one appears inline.
 *   · Reconciliation READS AND REPORTS. `runReconciliation` cannot change
 *     money state, because the function it calls contains no write to a
 *     money table. Corrections are explicit admin actions.
 */
import type {
  ChargebackRow, ReconciliationDiscrepancyRow, ReconciliationRunRow,
  RecoveryCaseRow, TaxIdentityRow, TaxRateRow, TdsLedgerRow,
} from "../rows";
import type {
  Chargeback, Discrepancy, EarningsStatement, GatewayLedgerRow, Payout,
  ReconciliationRun, RecoveryCase, TaxIdentity, TaxRate, TdsCalculation, TdsEntry,
  PlatformFeeRule, PlatformFeeRuleInput,
} from "../types";
import { asRow, asRows, assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

const toChargeback = (r: ChargebackRow): Chargeback => ({
  id: r.id,
  orderId: r.order_id,
  gatewayChargebackId: r.gateway_chargeback_id,
  amountPaise: r.amount_paise,
  reason: r.reason,
  status: r.status,
  afterRelease: r.after_release === true,
  evidence: r.evidence ?? {},
  evidenceSubmittedAt: r.evidence_submitted_at,
  receivedAt: r.received_at,
});

const toRecovery = (r: RecoveryCaseRow): RecoveryCase => ({
  id: r.id,
  mentorId: r.mentor_id,
  chargebackId: r.chargeback_id,
  amountPaise: r.amount_paise,
  status: r.status,
  exposurePaise: r.exposure_paise,
  note: r.note,
  createdAt: r.created_at,
  resolvedAt: r.resolved_at,
});

const toDiscrepancy = (r: ReconciliationDiscrepancyRow): Discrepancy => ({
  id: r.id,
  runId: r.run_id,
  orderId: r.order_id,
  gatewayOrderId: r.gateway_order_id,
  kind: r.kind,
  ourState: r.our_state,
  theirState: r.their_state,
  ourAmountPaise: r.our_amount_paise,
  theirAmountPaise: r.their_amount_paise,
  status: r.status,
  resolution: r.resolution,
  resolvedAt: r.resolved_at,
  escalatedAt: r.escalated_at,
  createdAt: r.created_at,
});

export function financeRepo(client: ClientGetter) {
  return {
    // ── Commission rules (134) ─────────────────────────────────────────
    async platformFeeRules(): Promise<PlatformFeeRule[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("platform_fee_rules_current", {});
      assertOk(error);
      return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
        id: String(r.id),
        name: String(r.name ?? "Commission rule"),
        priority: Number(r.priority ?? 0),
        enabled: r.enabled === true,
        feeBps: Number(r.fee_bps ?? 0),
        sessionId: (r.session_id as string | null) ?? null,
        mentorId: (r.mentor_id as string | null) ?? null,
        verticalKey: (r.vertical_key as string | null) ?? null,
        minAmountPaise: r.min_amount_paise == null ? null : Number(r.min_amount_paise),
        maxAmountPaise: r.max_amount_paise == null ? null : Number(r.max_amount_paise),
        minSeriesIndex: r.min_series_index == null ? null : Number(r.min_series_index),
        maxSeriesIndex: r.max_series_index == null ? null : Number(r.max_series_index),
        minSeriesOccurrences: r.min_series_occurrences == null ? null : Number(r.min_series_occurrences),
        maxSeriesOccurrences: r.max_series_occurrences == null ? null : Number(r.max_series_occurrences),
        mentorIncidentKind: (r.mentor_incident_kind as PlatformFeeRule["mentorIncidentKind"]) ?? null,
        minMentorIncidents: r.min_mentor_incidents == null ? null : Number(r.min_mentor_incidents),
        incidentLookbackDays: r.incident_lookback_days == null ? null : Number(r.incident_lookback_days),
        effectiveFrom: String(r.effective_from ?? ""),
        note: (r.note as string | null) ?? null,
        setBy: (r.set_by as string | null) ?? null,
      }));
    },

    async savePlatformFeeRule(input: PlatformFeeRuleInput): Promise<{ id: string; replacedId: string | null }> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_save_platform_fee_rule", {
        p_rule_id: input.id ?? null,
        p_name: input.name,
        p_priority: input.priority,
        p_enabled: input.enabled,
        p_fee_bps: input.feeBps,
        p_session_id: input.sessionId,
        p_mentor_id: input.mentorId,
        p_vertical_key: input.verticalKey,
        p_min_amount_paise: input.minAmountPaise,
        p_max_amount_paise: input.maxAmountPaise,
        p_min_series_index: input.minSeriesIndex,
        p_max_series_index: input.maxSeriesIndex,
        p_min_series_occurrences: input.minSeriesOccurrences,
        p_max_series_occurrences: input.maxSeriesOccurrences,
        p_mentor_incident_kind: input.mentorIncidentKind,
        p_min_mentor_incidents: input.minMentorIncidents,
        p_incident_lookback_days: input.incidentLookbackDays,
        p_reason: input.reason,
      });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      return { id: String(r.id ?? ""), replacedId: (r.replaced_id as string | null) ?? null };
    },

    async retirePlatformFeeRule(ruleId: string, reason: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("admin_retire_platform_fee_rule", { p_rule_id: ruleId, p_reason: reason });
      assertOk(error);
    },

    // ── Chargebacks ─────────────────────────────────────────────────────
    async chargebacks(status?: Chargeback["status"]): Promise<Chargeback[]> {
      const sb = await client();
      let q = sb.from("chargebacks").select("*").order("received_at", { ascending: false });
      if (status) q = q.eq("status", status);
      const { data } = await q;
      return asRows<ChargebackRow>(data).map(toChargeback);
    },

    async chargeback(id: string): Promise<Chargeback | null> {
      const sb = await client();
      const { data } = await sb.from("chargebacks").select("*").eq("id", id).maybeSingle();
      const row = asRow<ChargebackRow>(data);
      return row ? toChargeback(row) : null;
    },

    /**
     * Intake. Idempotent on the aggregator's id — a retried notification
     * must not open two cases. Evidence is assembled inside the RPC, while
     * it still exists.
     */
    async recordChargeback(input: {
      gatewayChargebackId: string;
      gatewayOrderId: string;
      amountPaise: number;
      reason: string;
    }): Promise<{
      chargebackId: string; created: boolean; afterRelease: boolean;
      recoveryCaseId: string | null; learnerFlagged: boolean;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("record_chargeback", {
        p_gateway_chargeback_id: input.gatewayChargebackId,
        p_gateway_order_id: input.gatewayOrderId,
        p_amount_paise: input.amountPaise,
        p_reason: input.reason,
      });
      assertOk(error);
      const r = (data ?? {}) as {
        chargeback_id?: string; created?: boolean; after_release?: boolean;
        recovery_case_id?: string | null; learner_flagged?: boolean;
      };
      return {
        chargebackId: r.chargeback_id ?? "",
        created: r.created === true,
        afterRelease: r.after_release === true,
        recoveryCaseId: r.recovery_case_id ?? null,
        learnerFlagged: r.learner_flagged === true,
      };
    },

    async submitEvidence(chargebackId: string): Promise<{ status: string }> {
      const sb = await client();
      const { data, error } = await sb.rpc("submit_chargeback_evidence", {
        p_chargeback_id: chargebackId,
      });
      assertOk(error);
      return { status: ((data ?? {}) as { status?: string }).status ?? "" };
    },

    // ── Recovery ────────────────────────────────────────────────────────
    async recoveryCases(mentorId?: string): Promise<RecoveryCase[]> {
      const sb = await client();
      let q = sb.from("recovery_cases").select("*").order("created_at", { ascending: false });
      if (mentorId) q = q.eq("mentor_id", mentorId);
      const { data } = await q;
      return asRows<RecoveryCaseRow>(data).map(toRecovery);
    },

    /** Total the platform is currently exposed to. A number on a screen. */
    async openExposurePaise(): Promise<number> {
      const sb = await client();
      const { data } = await sb
        .from("recovery_cases").select("exposure_paise").eq("status", "open");
      return asRows<{ exposure_paise: number }>(data)
        .reduce((sum, r) => sum + (r.exposure_paise ?? 0), 0);
    },

    async resolveRecovery(
      caseId: string,
      outcome: "recovered" | "written_off" | "waived",
      note: string
    ): Promise<{ status: string; payoutsUnheld: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("resolve_recovery_case", {
        p_case_id: caseId, p_outcome: outcome, p_note: note,
      });
      assertOk(error);
      const r = (data ?? {}) as { status?: string; payouts_unheld?: boolean };
      return { status: r.status ?? outcome, payoutsUnheld: r.payouts_unheld === true };
    },

    // ── Payout failures ─────────────────────────────────────────────────
    async recordPayoutFailure(payoutId: string, reason: string): Promise<{
      attempt: number; final: boolean; nextRetryAt: string | null;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("record_payout_failure", {
        p_payout_id: payoutId, p_reason: reason,
      });
      assertOk(error);
      const r = (data ?? {}) as { attempt?: number; final?: boolean; next_retry_at?: string | null };
      return { attempt: r.attempt ?? 1, final: r.final === true, nextRetryAt: r.next_retry_at ?? null };
    },

    /**
     * What the next batch should pick up. Exhausted payouts are INCLUDED
     * and flagged: the whole point is that a failed payout never becomes
     * invisible to the mentor waiting for it.
     */
    async payoutsDueForRetry(): Promise<Pick<Payout,
      "id" | "mentorId" | "sessionId" | "amountPaise" | "attempts" | "maxAttempts"
      | "failureReason" | "nextRetryAt" | "exhausted">[]> {
      const sb = await client();
      /**
       * ⚠️  `claim_payouts_for_retry`, NOT `payouts_due_for_retry`.
       *
       *     The old function is a plain SELECT with no lock and no state
       *     change, so two overlapping cron sweeps received the same payout
       *     and both submitted a gateway transfer for it. Migration 207 has
       *     the full sequence; the short version is that listing work is not
       *     the same as taking it.
       *
       *     The shape of the result is identical, so nothing above this line
       *     changes — which is the point. The read-only function still
       *     exists for reporting.
       */
      const { data, error } = await sb.rpc("claim_payouts_for_retry", {});
      assertOk(error);
      const rows = (data ?? []) as {
        id: string; mentor_id: string; session_id: string | null;
        amount_paise: number; attempts: number; max_attempts: number;
        failure_reason: string | null; next_retry_at: string | null; exhausted: boolean;
      }[];
      return rows.map((r) => ({
        id: r.id, mentorId: r.mentor_id, sessionId: r.session_id,
        amountPaise: r.amount_paise, attempts: r.attempts, maxAttempts: r.max_attempts,
        failureReason: r.failure_reason, nextRetryAt: r.next_retry_at,
        exhausted: r.exhausted === true,
      }));
    },

    // ── Tax ─────────────────────────────────────────────────────────────
    /**
     * The ONLY way application code learns a rate. Returns null when
     * nothing is configured, and callers must handle that rather than
     * falling back to a hardcoded number.
     */
    async currentTaxRate(kind: "gst" | "tds"): Promise<TaxRate | null> {
      const sb = await client();
      const today = new Date().toISOString().slice(0, 10);
      const { data } = await sb
        .from("tax_rates")
        .select("*")
        .eq("kind", kind)
        .lte("effective_from", today)
        .order("effective_from", { ascending: false });

      const row = asRows<TaxRateRow>(data)
        .find((r) => r.effective_to === null || r.effective_to > today);
      return row
        ? {
            kind: row.kind, code: row.code, label: row.label, rateBps: row.rate_bps,
            thresholdPaise: row.threshold_paise, effectiveFrom: row.effective_from,
            note: row.note,
          }
        : null;
    },

    async taxIdentity(): Promise<TaxIdentity | null> {
      const sb = await client();
      const { data } = await sb.from("tax_identity").select("*").maybeSingle();
      const row = asRow<TaxIdentityRow>(data);
      return row
        ? {
            legalName: row.legal_name, gstin: row.gstin, address: row.address,
            placeOfSupplyStateCode: row.place_of_supply_state_code,
          }
        : null;
    },

    /** Below the threshold this carries a reason, never a silent zero. */
    async computeTds(mentorId: string, grossPaise: number): Promise<TdsCalculation> {
      const sb = await client();
      const { data, error } = await sb.rpc("compute_payout_tds", {
        p_mentor_id: mentorId, p_gross_paise: grossPaise,
      });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      return {
        grossPaise: Number(r.gross_paise ?? grossPaise),
        tdsPaise: Number(r.tds_paise ?? 0),
        netPaise: Number(r.net_paise ?? grossPaise),
        section: (r.section as string) ?? null,
        rateBps: Number(r.rate_bps ?? 0),
        thresholdPaise: r.threshold_paise == null ? null : Number(r.threshold_paise),
        cumulativeGrossPaise: Number(r.cumulative_gross_paise ?? grossPaise),
        financialYear: String(r.financial_year ?? ""),
        thresholdCrossed: r.threshold_crossed === true,
        reason: String(r.reason ?? ""),
      };
    },

    async applyTds(payoutId: string): Promise<{
      applied: boolean; tdsPaise: number; netPaise: number;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("apply_payout_tds", { p_payout_id: payoutId });
      assertOk(error);
      const r = (data ?? {}) as { applied?: boolean; tds_paise?: number; net_paise?: number };
      return {
        applied: r.applied === true,
        tdsPaise: r.tds_paise ?? 0,
        netPaise: r.net_paise ?? 0,
      };
    },

    async tdsStatement(mentorId: string, financialYear?: string): Promise<TdsEntry[]> {
      const sb = await client();
      let q = sb.from("tds_ledger").select("*").eq("mentor_id", mentorId);
      if (financialYear) q = q.eq("financial_year", financialYear);
      const { data } = await q.order("created_at", { ascending: false });
      return asRows<TdsLedgerRow>(data).map((r) => ({
        id: r.id, mentorId: r.mentor_id, payoutId: r.payout_id,
        financialYear: r.financial_year, grossPaise: r.gross_paise,
        tdsPaise: r.tds_paise, section: r.section, rateBps: r.rate_bps,
        cumulativeGrossPaise: r.cumulative_gross_paise, createdAt: r.created_at,
      }));
    },

    // ── Reconciliation ──────────────────────────────────────────────────
    /**
     * Compare our ledger with theirs and RECORD THE DIFFERENCES. It cannot
     * change an order, a payout, a refund or an invoice — that absence is
     * the design, not an omission.
     */
    async runReconciliation(
      runDate: string,
      gateway: string,
      theirRows: GatewayLedgerRow[]
    ): Promise<{ runId: string; compared: number; matched: number; discrepancies: number; status: string }> {
      const sb = await client();
      const { data, error } = await sb.rpc("run_reconciliation", {
        p_run_date: runDate,
        p_gateway: gateway,
        // snake_case at the seam: the RPC reads the aggregator's own shape.
        p_rows: theirRows.map((r) => ({
          gateway_order_id: r.gatewayOrderId,
          status: r.status,
          amount_paise: r.amountPaise,
          refunded_paise: r.refundedPaise,
        })),
      });
      assertOk(error);
      const r = (data ?? {}) as {
        run_id?: string; compared?: number; matched?: number;
        discrepancies?: number; status?: string;
      };
      return {
        runId: r.run_id ?? "",
        compared: r.compared ?? 0,
        matched: r.matched ?? 0,
        discrepancies: r.discrepancies ?? 0,
        status: r.status ?? "failed",
      };
    },

    async runs(limit = 30): Promise<ReconciliationRun[]> {
      const sb = await client();
      const { data } = await sb
        .from("reconciliation_runs")
        .select("*")
        .order("run_date", { ascending: false })
        .limit(limit);
      return asRows<ReconciliationRunRow>(data).map((r) => ({
        id: r.id, runDate: r.run_date, gateway: r.gateway, compared: r.compared,
        matched: r.matched, discrepancies: r.discrepancies, status: r.status,
        startedAt: r.started_at, finishedAt: r.finished_at,
      }));
    },

    /** The admin queue. Escalated first — 48 hours unresolved is a problem. */
    async openDiscrepancies(): Promise<Discrepancy[]> {
      const sb = await client();
      const { data } = await sb
        .from("reconciliation_discrepancies")
        .select("*")
        .in("status", ["open", "escalated"])
        .order("created_at", { ascending: true });
      return asRows<ReconciliationDiscrepancyRow>(data)
        .map(toDiscrepancy)
        .sort((a, b) => Number(b.status === "escalated") - Number(a.status === "escalated"));
    },

    async resolveDiscrepancy(id: string, resolution: string): Promise<{ status: string }> {
      const sb = await client();
      const { data, error } = await sb.rpc("resolve_discrepancy", {
        p_id: id, p_resolution: resolution,
      });
      assertOk(error);
      return { status: ((data ?? {}) as { status?: string }).status ?? "resolved" };
    },

    // ── F21: non-delivery actually refunds ──────────────────────────────
    /**
     * Refund every held order on a session that did not happen.
     * No-op unless the session is already in a non-delivery state.
     */
    async autoRefundSession(sessionId: string): Promise<{
      refunded: number; totalPaise: number;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("auto_refund_session", {
        p_session_id: sessionId,
      });
      assertOk(error);
      const r = (data ?? {}) as { refunded?: number; total_paise?: number };
      return { refunded: r.refunded ?? 0, totalPaise: r.total_paise ?? 0 };
    },

    // ── G2: the annual earnings statement ───────────────────────────────
    /** Raises CONFLICT if the total disagrees with the TDS ledger. */
    async earningsStatement(mentorId: string, financialYear: string): Promise<EarningsStatement> {
      const sb = await client();
      const { data, error } = await sb.rpc("earnings_statement", {
        p_mentor_id: mentorId, p_financial_year: financialYear,
      });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      return {
        mentorId: String(r.mentor_id ?? mentorId),
        financialYear: String(r.financial_year ?? financialYear),
        grossPaise: Number(r.gross_paise ?? 0),
        platformFeePaise: Number(r.platform_fee_paise ?? 0),
        tdsPaise: Number(r.tds_paise ?? 0),
        netPaise: Number(r.net_paise ?? 0),
        legalName: (r.legal_name as string | null) ?? null,
        gstin: (r.gstin as string | null) ?? null,
        tan: (r.tan as string | null) ?? null,
        payouts: ((r.payouts ?? []) as Record<string, unknown>[]).map((p) => ({
          payoutId: String(p.payout_id),
          paidAt: String(p.paid_at),
          sessionId: (p.session_id as string | null) ?? null,
          sessionTitle: (p.session_title as string | null) ?? null,
          grossPaise: Number(p.gross_paise ?? 0),
          tdsPaise: Number(p.tds_paise ?? 0),
          netPaise: Number(p.net_paise ?? 0),
        })),
      };
    },

    async escalateStale(hours = 48): Promise<{ escalated: number }> {
      const sb = await client();
      const { data, error } = await sb.rpc("escalate_stale_discrepancies", { p_hours: hours });
      assertOk(error);
      return { escalated: ((data ?? {}) as { escalated?: number }).escalated ?? 0 };
    },
  };
}

export type FinanceRepo = ReturnType<typeof financeRepo>;
