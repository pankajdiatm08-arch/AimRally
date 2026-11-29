/**
 * Payments, escrow, refunds, payouts and invoices.
 *
 * Every mutation is a security-definer RPC. Not one of them is a table
 * write, and that is not stylistic:
 *
 *   · `recordEvent` is the ONLY door money moves through, and its
 *     idempotency is a unique constraint on the aggregator's event id —
 *     not a check in a handler, which is how people get charged twice.
 *   · `issueInvoice` takes a row lock on the series so numbering is
 *     gapless. `max(number)+1` races and leaves holes an auditor will ask
 *     about.
 *   · `releasePayout` recomputes what is actually available from the
 *     order, prior payouts and refunds, rather than trusting a caller.
 *
 * Amounts are integer paise everywhere.
 */
import type {
  InvoiceRow, PaymentOrderRow, PayoutAccountRow, PayoutOnboardingRequestRow, PayoutRow, RefundRow,
} from "../rows";
import type {
  AdminPayoutOnboardingRequest, CreditLedgerEntry, Invoice, PaymentOrder, Payout, RefundGrant,
  PayoutAccount, PayoutOnboardingRequest, ReleasableOrder, Refund, RefundSituation, StrandedRefund,
} from "../types";
import { asRow, asRows, assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

const toOrder = (r: PaymentOrderRow): PaymentOrder => ({
  id: r.id,
  sessionId: r.session_id,
  campaignId: r.campaign_id,
  learnerId: r.learner_id,
  // Falls back to the learner for rows written before migration 024.
  payerUserId: r.payer_user_id ?? r.learner_id,
  mentorId: r.mentor_id,
  gatewayOrderId: r.gateway_order_id,
  gatewayPaymentId: r.gateway_payment_id ?? null,
  gateway: r.gateway,
  amountPaise: r.amount_paise,
  platformFeePaise: r.platform_fee_paise,
  mentorAmountPaise: r.mentor_amount_paise,
  status: r.status,
  refundedPaise: r.refunded_paise ?? 0,
  paidAt: r.paid_at,
  releasedAt: r.released_at,
  createdAt: r.created_at,
});

const toInvoice = (r: InvoiceRow): Invoice => ({
  id: r.id,
  orderId: r.order_id,
  invoiceNumber: r.invoice_number,
  learnerId: r.learner_id,
  amountPaise: r.amount_paise,
  platformFeePaise: r.platform_fee_paise,
  issuedAt: r.issued_at,
  taxableValuePaise: r.taxable_value_paise,
  taxRateBps: r.tax_rate_bps,
  taxAmountPaise: r.tax_amount_paise,
  sacCode: r.sac_code,
  gstin: r.gstin,
  // 284. Absent on a mock row issued before the stamp existed — null means
  // "not recorded", and the page falls back to the model in force now.
  businessModel: r.business_model === "seller" || r.business_model === "marketplace" ? r.business_model : null,
});


const toOnboarding = (r: PayoutOnboardingRequestRow): PayoutOnboardingRequest => ({
  id: r.id, status: r.status, provider: r.provider,
  mentorNote: r.mentor_note, operatorNote: r.operator_note,
  kycStatus: r.kyc_status, requestedAt: r.requested_at,
  updatedAt: r.updated_at, resolvedAt: r.resolved_at,
});

const toPayout = (r: PayoutRow): Payout => {
  const attempts = r.attempts ?? 0;
  const maxAttempts = r.max_attempts ?? 3;
  return {
    id: r.id,
    mentorId: r.mentor_id,
    sessionId: r.session_id,
    orderId: r.order_id,
    amountPaise: r.amount_paise,
    tranche: r.tranche,
    status: r.status,
    createdAt: r.created_at,
    paidAt: r.paid_at,
    failureReason: r.failure_reason,
    attempts,
    maxAttempts,
    nextRetryAt: r.next_retry_at,
    tdsPaise: r.tds_paise ?? 0,
    // A payout written before TDS existed has no net recorded; gross is
    // what was sent, so falling back to it is correct rather than showing
    // a mentor a zero.
    netPaise: r.net_paise ?? r.amount_paise,
    exhausted: r.status === "failed" && attempts >= maxAttempts,
    payoutMethod: payoutMethodOf(r.payout_method),
  };
};

/**
 * 283. The column is NOT NULL in Postgres. A mock CSV row written before 283
 * has none, and every payout before 283 went through Route — the only
 * method there was — so that is what it reads as. An unknown value reads as
 * `manual`, the one method under which the app itself sends nothing.
 */
function payoutMethodOf(v: string | null | undefined): Payout["payoutMethod"] {
  if (v == null || v === "") return "route";
  return v === "route" || v === "automatic" ? v : "manual";
}

export function paymentsRepo(client: ClientGetter) {
  return {
    async order(orderId: string): Promise<PaymentOrder | null> {
      const sb = await client();
      const { data } = await sb.from("payment_orders").select("*").eq("id", orderId).maybeSingle();
      const row = asRow<PaymentOrderRow>(data);
      return row ? toOrder(row) : null;
    },

    /**
     * Everyone whose seat this order buys.
     *
     * `learner_id` is only the FIRST beneficiary, not the whole list — a
     * parent buying four seats has one learner_id and four rows here. Code
     * that treats the two as interchangeable is how three of those four
     * seats were never confirmed on capture (185).
     */
    async orderBeneficiaries(orderId: string): Promise<string[]> {
      const sb = await client();
      const { data } = await sb
        .from("order_beneficiaries")
        .select("user_id")
        .eq("order_id", orderId);
      return asRows<{ user_id: string }>(data).map((r) => r.user_id);
    },

    /**
     * 183. Orders no webhook can reach, because nothing bound them to an
     * aggregator order.
     *
     * ⚠️  `serviceStore()` ONLY. The view is granted to `service_role`
     *     alone and deliberately so: it spans every learner, which no
     *     user-scoped policy should ever return. The caller carries the
     *     authority — see `/api/admin/reconciliation/bindings`.
     */
    async unboundOrders(): Promise<{
      orderId: string; sessionId: string | null; learnerId: string;
      payerUserId: string | null; amountPaise: number; status: string;
      createdAt: string; unmatchedCaptureEvents: number;
    }[]> {
      const sb = await client();
      const { data } = await sb
        .from("unbound_payment_orders")
        .select("*")
        .order("created_at", { ascending: true })
        .limit(500);

      return asRows<{
        order_id: string; session_id: string | null; learner_id: string;
        payer_user_id: string | null; amount_paise: number; status: string;
        created_at: string; unmatched_capture_events: number;
      }>(data).map((r) => ({
        orderId: r.order_id,
        sessionId: r.session_id ?? null,
        learnerId: r.learner_id,
        payerUserId: r.payer_user_id ?? null,
        amountPaise: Number(r.amount_paise ?? 0),
        status: r.status,
        createdAt: r.created_at,
        unmatchedCaptureEvents: Number(r.unmatched_capture_events ?? 0),
      }));
    },

    /**
     * 189. Queue a full refund for every order that captured money and
     * seated nobody.
     *
     * ⚠️  `serviceStore()` ONLY, and never from the webhook transaction:
     *     `queue_refund_intent_internal` raises on refusal, and a raise
     *     inside the capture would roll back the record that money moved.
     */
    async queueUnseatedRefunds(limit = 100): Promise<number> {
      const sb = await client();
      const { data, error } = await sb.rpc("queue_unseated_refunds", { p_limit: limit });
      assertOk(error);
      return Number((data as { queued?: number } | null)?.queued ?? 0);
    },

    /**
     * Which parts of the class this order actually bought (029).
     *
     * ⚠️  AN EMPTY RESULT MEANS THE WHOLE CLASS, NOT "NOTHING".
     *
     *     `order_chapters` is absent for an ordinary whole-class purchase —
     *     that is the documented meaning of the table, and reading empty as
     *     "bought nothing" would blank the ledger for the common case.
     *
     *     Two queries rather than a nested select: the mock driver does not
     *     resolve embedded resources, and a join that works on one driver and
     *     silently returns nothing on the other is the divergence this
     *     codebase keeps paying for.
     */
    async chaptersBoughtBy(orderId: string): Promise<{ id: string; title: string }[]> {
      const sb = await client();
      const { data: links } = await sb
        .from("order_chapters")
        .select("chapter_id")
        .eq("order_id", orderId);

      const ids = asRows<{ chapter_id: string }>(links).map((r) => r.chapter_id);
      if (ids.length === 0) return [];

      const { data: chapters } = await sb
        .from("session_chapters")
        .select("id,title,sort_order")
        .in("id", ids)
        .order("sort_order", { ascending: true });

      return asRows<{ id: string; title: string }>(chapters)
        .map((c) => ({ id: c.id, title: c.title }));
    },

    async orderForSession(sessionId: string, learnerId: string): Promise<PaymentOrder | null> {
      const sb = await client();
      const { data } = await sb
        .from("payment_orders")
        .select("*")
        .eq("session_id", sessionId)
        .eq("learner_id", learnerId)
        .maybeSingle();
      const row = asRow<PaymentOrderRow>(data);
      return row ? toOrder(row) : null;
    },

    /**
     * Every order created on or before a date. For reconciliation only —
     * it is the whole ledger, so it runs on the service store and never
     * from a user-facing path.
     */
    async allOrdersUpTo(date: string): Promise<PaymentOrder[]> {
      const sb = await client();
      const { data } = await sb
        .from("payment_orders")
        .select("*")
        .lte("created_at", `${date}T23:59:59.999Z`)
        .order("created_at", { ascending: true });
      return asRows<PaymentOrderRow>(data).map(toOrder);
    },

    async myOrders(learnerId: string): Promise<PaymentOrder[]> {
      const sb = await client();
      const { data } = await sb
        .from("payment_orders")
        .select("*")
        .eq("learner_id", learnerId)
        .order("created_at", { ascending: false });
      return asRows<PaymentOrderRow>(data).map(toOrder);
    },

    /**
     * The commission quote that applies right now. Postgres resolves the
     * priority rules first and falls back to the effective-dated
     * global/vertical schedule; callers never choose the money split.
     */
    async platformFeeBpsForSession(sessionId: string): Promise<number> {
      const sb = await client();
      const { data, error } = await sb.rpc("platform_fee_bps_for_session", {
        p_session_id: sessionId,
      });
      assertOk(error);
      const bps = Number(data);
      return Number.isFinite(bps) && bps >= 0 ? bps : 0;
    },

    /** Idempotent — asking twice returns the same order, never a second. */
    async createOrder(sessionId: string): Promise<{
      orderId: string; amountPaise: number; platformFeePaise: number;
      status: string; created: boolean;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("create_payment_order", {
        p_session_id: sessionId,
      });
      assertOk(error);
      const r = (data ?? {}) as {
        order_id?: string; amount_paise?: number; platform_fee_paise?: number;
        status?: string; created?: boolean;
      };
      return {
        orderId: r.order_id ?? "",
        amountPaise: r.amount_paise ?? 0,
        platformFeePaise: r.platform_fee_paise ?? 0,
        status: r.status ?? "created",
        created: r.created === true,
      };
    },

    /**
     * ⚠️  AN RPC, BECAUSE THE DIRECT UPDATE SILENTLY DID NOTHING.
     *
     *     This was a plain `.update()` on `payment_orders` through the
     *     user-scoped client. That table has ONE policy —
     *     `payment_orders_party_read`, `for select` — and no UPDATE policy at
     *     all. RLS does not raise for an update with no permitted rows: it
     *     updates ZERO and returns no error, so `assertOk` passed and the
     *     caller believed the binding had happened.
     *
     *     It had not. `gateway_order_id` stayed NULL on every order the app
     *     ever created, and `record_payment_event` binds a webhook by exactly
     *     that column — so no real payment could ever be matched to its
     *     order. Measured: a valid signed webhook returned
     *     `movedMoney: false` with `error = 'no matching order'`.
     *
     *     182 moves the authority into the database, where it can refuse a
     *     re-bind to a different gateway order and cannot be a no-op.
     */
    async attachGatewayOrder(orderId: string, gatewayOrderId: string, gateway?: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("attach_gateway_order", {
        p_order_id: orderId,
        p_gateway_order_id: gatewayOrderId,
        // 285: the provider that created this binding, so everything after
        // it (webhook, refund, reconciliation) goes back through that one.
        // Omitted — never null-filled — for the mock aggregator, so a dry-run
        // binding is recorded exactly as it was before 285.
        ...(gateway ? { p_gateway: gateway } : {}),
      });
      assertOk(error);
    },

    /**
     * The only door money moves through. `duplicate: true` is the normal
     * answer to a gateway retry, not an error.
     */
    async recordEvent(input: {
      externalEventId: string;
      gatewayOrderId: string | null;
      eventType: string;
      amountPaise: number | null;
      signatureValid: boolean;
      payload: Record<string, unknown>;
      /**
       * 285, for a provider whose payload is not Razorpay's shape: which
       * gateway signed it, and the payment / refund it names. All omitted
       * for Razorpay and the mock, which take the pre-285 path unchanged.
       */
      gateway?: string;
      gatewayPaymentId?: string | null;
      gatewayRefundId?: string | null;
    }): Promise<{
      duplicate: boolean; movedMoney: boolean; orderId?: string;
      /**
       * 267: a DIFFERENT payment was captured on an order already paid — the
       * learner was charged twice. The database has recorded it, audited it
       * and queued its full refund; nothing about the order itself happened.
       */
      secondCapture: boolean;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("record_payment_event", {
        p_external_event_id: input.externalEventId,
        p_gateway_order_id: input.gatewayOrderId,
        p_event_type: input.eventType,
        p_amount_paise: input.amountPaise,
        p_signature_valid: input.signatureValid,
        p_payload: input.payload,
        ...(input.gateway
          ? {
              p_gateway: input.gateway,
              p_gateway_payment_id: input.gatewayPaymentId ?? null,
              p_gateway_refund_id: input.gatewayRefundId ?? null,
            }
          : {}),
      });
      assertOk(error);
      const r = (data ?? {}) as {
        duplicate?: boolean; moved_money?: boolean; order_id?: string; second_capture?: boolean;
      };
      return {
        duplicate: r.duplicate === true,
        movedMoney: r.moved_money === true,
        orderId: r.order_id,
        secondCapture: r.second_capture === true,
      };
    },

    /**
     * 273. The durable record of a webhook whose signature did not verify.
     * Never the money door: one forensic row under a `rejected:<id>:<uuid>`
     * key, so the claimed event id stays unconsumed. Service role only.
     */
    async recordRejectedEvent(input: {
      externalEventId: string;
      eventType: string;
      reason: string;
    }): Promise<{ recorded: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("record_rejected_payment_event", {
        p_external_event_id: input.externalEventId,
        p_event_type: input.eventType,
        p_reason: input.reason,
      });
      assertOk(error);
      const r = (data ?? {}) as { recorded?: boolean };
      return { recorded: r.recorded === true };
    },

    async issueInvoice(orderId: string): Promise<{ invoiceId: string; invoiceNumber?: string; created: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("issue_invoice", { p_order_id: orderId });
      assertOk(error);
      const r = (data ?? {}) as { invoice_id?: string; invoice_number?: string; created?: boolean };
      return {
        invoiceId: r.invoice_id ?? "",
        invoiceNumber: r.invoice_number,
        created: r.created === true,
      };
    },

    // ── Store credit (159) ─────────────────────────────────────────────

    /**
     * Spendable balance in integer paise.
     *
     * Derived from the ledger every time, never read from a column — a
     * stored balance plus a ledger is two sources of truth for money, and
     * when they disagree neither can be trusted.
     */
    async creditBalance(userId: string): Promise<number> {
      const sb = await client();
      const { data, error } = await sb.rpc("credit_balance", { p_user_id: userId });
      assertOk(error);
      return Number(data ?? 0);
    },

    /** The entries behind that number, newest first. */
    async creditLedger(userId: string, limit = 50): Promise<CreditLedgerEntry[]> {
      const sb = await client();
      const { data, error } = await sb
        .from("learner_credit_ledger")
        .select("id, delta_paise, kind, reason, expires_at, created_at")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(limit);
      assertOk(error);
      return asRows<Record<string, unknown>>(data).map((r) => ({
        id: String(r.id),
        deltaPaise: Number(r.delta_paise ?? 0),
        kind: String(r.kind) as CreditLedgerEntry["kind"],
        reason: String(r.reason ?? ""),
        expiresAt: r.expires_at == null ? null : String(r.expires_at),
        createdAt: r.created_at == null ? null : String(r.created_at),
      }));
    },

    /** Apply credit to an order. Refuses `INSUFFICIENT_CREDIT`. */
    async spendCredit(orderId: string, amountPaise: number): Promise<{
      spentPaise: number; balancePaise: number;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("spend_credit", {
        p_order_id: orderId, p_amount_paise: amountPaise,
      });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      return {
        spentPaise: Number(r.spent_paise ?? amountPaise),
        balancePaise: Number(r.balance_paise ?? 0),
      };
    },

    /**
     * Post the negative entry for every lapsed credit. Service-role only.
     *
     * Returns how many were expired. `credit_balance` already ignores a
     * lapsed entry, so this does not change what anybody can spend — it
     * makes the LEDGER add up, which is why expiry is an entry rather than a
     * deletion.
     */
    async expireLapsedCredit(): Promise<number> {
      const sb = await client();
      const { data, error } = await sb.rpc("expire_lapsed_credit", {});
      assertOk(error);
      return Number(data ?? 0);
    },

    /** Staff, either direction. Refuses a reason under ten characters. */
    async adjustCredit(userId: string, deltaPaise: number, reason: string): Promise<number> {
      const sb = await client();
      const { data, error } = await sb.rpc("adjust_credit", {
        p_user_id: userId, p_delta_paise: deltaPaise, p_reason: reason,
      });
      assertOk(error);
      return Number(data ?? 0);
    },

    /**
     * Settle a pending refund as credit — no gateway call, which is the
     * point. `learnerAsked` is the ONLY thing that permits this for a
     * non-delivery refund, and it is recorded.
     */
    async settleRefundAsCredit(input: {
      refundId: string; expiresAt?: string | null; learnerAsked?: boolean;
    }): Promise<{ refundId: string; amountPaise: number; railChosenBy: string }> {
      const sb = await client();
      const { data, error } = await sb.rpc("settle_refund_as_credit", {
        p_refund_id: input.refundId,
        p_expires_at: input.expiresAt ?? null,
        p_learner_asked: input.learnerAsked === true,
      });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      return {
        refundId: String(r.refund_id),
        amountPaise: Number(r.amount_paise ?? 0),
        railChosenBy: String(r.rail_chosen_by ?? "default"),
      };
    },

    // ── The staff refund matrix (158) ──────────────────────────────────

    async refundGrants(): Promise<RefundGrant[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("refund_grant_list", {});
      assertOk(error);
      return asRows<Record<string, unknown>>(data).map((r) => ({
        id: String(r.id),
        scope: String(r.scope) as RefundGrant["scope"],
        subjectId: r.subject_id == null ? null : String(r.subject_id),
        subjectName: String(r.subject_name ?? "Everybody"),
        canInitiate: r.can_initiate !== false,
        canSetPolicy: r.can_set_policy === true,
        allowedTiers: Array.isArray(r.allowed_tiers) ? r.allowed_tiers.map(String) : null,
        defaultRefundRail: r.default_refund_rail == null
          ? null : (String(r.default_refund_rail) as "cash" | "credit"),
        allowLearnerRailChoice: r.allow_learner_rail_choice == null
          ? null : r.allow_learner_rail_choice === true,
        reason: String(r.reason ?? ""),
        updatedAt: r.updated_at == null ? null : String(r.updated_at),
      }));
    },

    async upsertRefundGrant(input: {
      scope: RefundGrant["scope"];
      subjectId?: string | null;
      canInitiate: boolean;
      canSetPolicy: boolean;
      allowedTiers?: string[] | null;
      defaultRefundRail?: "cash" | "credit" | null;
      allowLearnerRailChoice?: boolean | null;
      reason: string;
    }): Promise<{ grantId: string }> {
      const sb = await client();
      const { data, error } = await sb.rpc("set_refund_grant", {
        p_scope: input.scope,
        p_subject_id: input.subjectId ?? null,
        p_can_initiate: input.canInitiate,
        p_can_set_policy: input.canSetPolicy,
        p_allowed_tiers: input.allowedTiers ?? null,
        p_default_rail: input.defaultRefundRail ?? null,
        p_learner_choice: input.allowLearnerRailChoice ?? null,
        p_reason: input.reason,
      });
      assertOk(error);
      return { grantId: String(data) };
    },

    /**
     * The effective capability for one subject, and WHICH ROW DECIDED.
     *
     * The deciding row is returned so a screen can say "your college has
     * turned this off" rather than silently hiding a button and leaving
     * somebody to ask support why it is missing.
     */
    async refundCapability(kind: "mentor" | "institution", subjectId: string): Promise<{
      canInitiate: boolean; canSetPolicy: boolean; allowedTiers: string[] | null; decidedBy: string;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("refund_capability", {
        p_subject_kind: kind, p_subject_id: subjectId,
      });
      assertOk(error);
      const r = asRows<Record<string, unknown>>(data)[0] ?? {};
      return {
        canInitiate: r.can_initiate !== false,
        canSetPolicy: r.can_set_policy === true,
        allowedTiers: Array.isArray(r.allowed_tiers) ? r.allowed_tiers.map(String) : null,
        decidedBy: String(r.decided_by ?? "platform"),
      };
    },

    /** What is offered for a refund, and why — cash, credit, and the choice. */
    async refundRail(input: {
      learnerId: string; mentorId: string; reasonCode: string;
    }): Promise<{ defaultRail: "cash" | "credit"; learnerMayChoose: boolean; decidedBy: string }> {
      const sb = await client();
      const { data, error } = await sb.rpc("resolve_refund_rail", {
        p_learner_id: input.learnerId,
        p_mentor_id: input.mentorId,
        p_reason_code: input.reasonCode,
      });
      assertOk(error);
      const r = asRows<Record<string, unknown>>(data)[0] ?? {};
      return {
        defaultRail: (r.default_rail === "credit" ? "credit" : "cash"),
        learnerMayChoose: r.learner_may_choose !== false,
        decidedBy: String(r.decided_by ?? "platform"),
      };
    },

    /**
     * A partner refunds a learner on their own class (157).
     *
     * Authority lives in Postgres — `mentor_request_refund` checks the
     * order's mentor against the caller. Deliberately not pre-empted here:
     * a check in two places is a check that can disagree with itself.
     */
    async mentorRequestRefund(input: {
      orderId: string; amountPaise: number; reason: string;
    }): Promise<{ refundId: string; amountPaise: number; reasonCode: string }> {
      const sb = await client();
      const { data, error } = await sb.rpc("mentor_request_refund", {
        p_order_id: input.orderId,
        p_amount_paise: input.amountPaise,
        p_reason: input.reason,
      });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      return {
        refundId: String(r.refund_id),
        amountPaise: Number(r.amount_paise ?? input.amountPaise),
        reasonCode: String(r.reason_code ?? "mentor_goodwill"),
      };
    },

    /** An institution refunds a learner on one of its cohorts (157). */
    async institutionRequestRefund(input: {
      orderId: string; cohortId: string; amountPaise: number; reason: string;
    }): Promise<{ refundId: string; amountPaise: number; reasonCode: string }> {
      const sb = await client();
      const { data, error } = await sb.rpc("institution_request_refund", {
        p_order_id: input.orderId,
        p_cohort_id: input.cohortId,
        p_amount_paise: input.amountPaise,
        p_reason: input.reason,
      });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      return {
        refundId: String(r.refund_id),
        amountPaise: Number(r.amount_paise ?? input.amountPaise),
        reasonCode: String(r.reason_code ?? "institution_discretion"),
      };
    },

    async requestRefund(
      orderId: string,
      amountPaise: number,
      /**
       * Null only on the learner's own refund (263): the database then
       * stores a neutral sentence for the reason code. For anyone else a
       * missing reason is still REASON_REQUIRED.
       */
      reason: string | null,
      /** Why. Defaults to admin_discretion when a caller does not say. */
      reasonCode?: string
    ): Promise<{
      refundId: string; amountPaise: number; creditNote?: string; reasonCode: string;
      /** The reason actually stored — the caller's, or 263's default. */
      reason?: string;
      /**
       * 264: the same learner request again — the refund that already
       * exists, NOT a new one. The caller must not submit it to the gateway
       * a second time; the first submission (or the retry sweep) owns it.
       */
      duplicate: boolean;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("request_refund", {
        p_order_id: orderId, p_amount_paise: amountPaise, p_reason: reason,
        p_reason_code: reasonCode ?? null,
      });
      assertOk(error);
      const r = (data ?? {}) as {
        refund_id?: string; amount_paise?: number; credit_note?: string; reason_code?: string;
        reason?: string; duplicate?: boolean;
      };
      return {
        refundId: r.refund_id ?? "",
        amountPaise: r.amount_paise ?? amountPaise,
        creditNote: r.credit_note,
        reasonCode: r.reason_code ?? "admin_discretion",
        reason: r.reason,
        duplicate: r.duplicate === true,
      };
    },

    /**
     * 264. The learner's or payer's own refund: they say what HAPPENED, and
     * Postgres checks it is true, computes the amount and the reason code
     * (net of anything already refunded or pending), keys it so a repeat is
     * the same refund, and — on a withdrawal from a class not yet begun —
     * gives up the seat, whatever comes back.
     *
     * `refundId` is null when nothing is owed and the seat was given up:
     * an honest ₹0 withdrawal, not an error.
     */
    async requestRefundForSituation(
      orderId: string,
      situation: RefundSituation,
      reason: string | null,
    ): Promise<{
      refundId: string | null; amountPaise: number; creditNote?: string; reasonCode: string;
      reason?: string; basis: string; seatReleased: boolean; duplicate: boolean;
      alreadyWithdrawn: boolean;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("request_refund_for_situation", {
        p_order_id: orderId, p_situation: situation, p_reason: reason,
      });
      assertOk(error);
      const r = (data ?? {}) as {
        refund_id?: string | null; amount_paise?: number; credit_note?: string | null;
        reason_code?: string; reason?: string; basis?: string; seat_released?: boolean;
        duplicate?: boolean; already_withdrawn?: boolean;
      };
      return {
        refundId: r.refund_id ?? null,
        amountPaise: Number(r.amount_paise ?? 0),
        creditNote: r.credit_note ?? undefined,
        reasonCode: r.reason_code ?? "policy_withdrawal",
        reason: r.reason,
        basis: r.basis ?? "",
        seatReleased: r.seat_released === true,
        duplicate: r.duplicate === true,
        alreadyWithdrawn: r.already_withdrawn === true,
      };
    },

    async recordRefundGatewayResult(input: {
      refundId: string; gatewayRefundId: string | null; success: boolean; error: string | null;
    }): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("record_refund_gateway_result", {
        p_refund_id: input.refundId,
        p_gateway_refund_id: input.gatewayRefundId,
        p_success: input.success,
        p_error: input.error,
      });
      assertOk(error);
    },

    /**
     * Migration 138 — atomically lease refund intents whose provider
     * submission is due. Only the service-role store can call the RPC.
     * The immutable refund id is reused as the gateway idempotency key.
     */
    async claimRefundsDueForSubmission(limit = 100): Promise<{
      refundId: string; orderId: string; amountPaise: number; reason: string;
      gatewayPaymentId: string | null; gatewayOrderId: string | null;
      attempts: number; maxAttempts: number;
    }[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("claim_refunds_due_for_submission", { p_limit: limit });
      assertOk(error);
      const rows = (data ?? []) as {
        refund_id: string; order_id: string; amount_paise: number; reason: string;
        gateway_payment_id: string | null; gateway_order_id: string | null;
        attempts: number; max_attempts: number;
      }[];
      return rows.map((r) => ({
        refundId: r.refund_id, orderId: r.order_id, amountPaise: Number(r.amount_paise),
        reason: r.reason, gatewayPaymentId: r.gateway_payment_id ?? null,
        gatewayOrderId: r.gateway_order_id ?? null, attempts: Number(r.attempts ?? 0),
        maxAttempts: Number(r.max_attempts ?? 5),
      }));
    },

    /**
     * 267. A pending, unsent refund whose order has no captured payment id
     * waits as `awaiting_payment_id`: still reserved, no attempt counted,
     * audited once. If the id is already there it is queued instead.
     *
     * ⚠️  `serviceStore()` ONLY — granted to the service role alone, like
     *     `record_refund_gateway_result`, which this replaces for exactly
     *     this one failure (a missing id is not a provider failure, and
     *     counting it as one exhausted the refund and released its money).
     */
    async parkRefundAwaitingPaymentReference(refundId: string, note: string | null): Promise<{
      parked: boolean; changed: boolean; state: string | null;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("park_refund_awaiting_payment_reference", {
        p_refund_id: refundId, p_error: note,
      });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      return { parked: r.parked === true, changed: r.changed === true, state: r.state == null ? null : String(r.state) };
    },

    /**
     * 267. Refunds finance must watch: parked for want of the order's
     * payment id, exhausted for that reason before 267, and second charges
     * being given back. Through `store()`: the RPC checks the finance scope
     * against `auth.uid()`, which a service client does not have (205).
     */
    async refundsNeedingAttention(limit = 200): Promise<StrandedRefund[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("finance_refunds_needing_attention", { p_limit: limit });
      assertOk(error);
      const parsed: unknown = typeof data === "string" ? JSON.parse(data) : data;
      const rows = Array.isArray(parsed) ? (parsed as Record<string, unknown>[]) : [];
      const text = (v: unknown) => (v == null ? null : String(v));
      const kindOf = (v: unknown): StrandedRefund["kind"] =>
        v === "second_capture" || v === "awaiting_payment_id" ? v : "exhausted_without_payment_id";
      return rows.map((r) => ({
        refundId: String(r.refund_id),
        kind: kindOf(r.kind),
        refundPaymentId: text(r.refund_payment_id),
        orderId: String(r.order_id),
        amountPaise: Number(r.amount_paise ?? 0),
        status: String(r.status ?? ""),
        state: String(r.state ?? ""),
        lastError: text(r.last_error),
        attempts: Number(r.attempts ?? 0),
        createdAt: String(r.created_at ?? ""),
        waitingSince: String(r.waiting_since ?? r.created_at ?? ""),
        sessionId: text(r.session_id),
        learnerId: text(r.learner_id),
        orderStatus: text(r.order_status),
        gatewayOrderId: text(r.gateway_order_id),
        paymentReferenceKnown: r.payment_reference_known === true,
      }));
    },

    async releasePayout(orderId: string, tranche = 1): Promise<{ payoutId: string; amountPaise: number }> {
      const sb = await client();
      const { data, error } = await sb.rpc("release_payout", {
        p_order_id: orderId, p_tranche: tranche,
      });
      assertOk(error);
      const r = (data ?? {}) as { payout_id?: string; amount_paise?: number };
      return { payoutId: r.payout_id ?? "", amountPaise: r.amount_paise ?? 0 };
    },

    /**
     * 038 — held orders for the release console. Finance scope, checked in
     * the RPC. Oldest first, because the oldest held order is the mentor who
     * has waited longest.
     */
    async releasableOrders(limit = 200): Promise<ReleasableOrder[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_releasable_orders", { p_limit: limit });
      assertOk(error);

      const ints = (v: unknown): number[] =>
        Array.isArray(v) ? v.map((x) => Number(x)).filter(Number.isFinite) : [];

      return asRows<Record<string, unknown>>(data).map((r) => ({
        orderId: String(r.order_id),
        sessionId: String(r.session_id),
        sessionTitle: r.session_title == null ? null : String(r.session_title),
        sessionStatus: r.session_status == null ? null : String(r.session_status),
        completedAt: r.completed_at == null ? null : String(r.completed_at),
        mentorId: r.mentor_id == null ? null : String(r.mentor_id),
        mentorName: r.mentor_name == null ? null : String(r.mentor_name),
        learnerName: r.learner_name == null ? null : String(r.learner_name),
        amountPaise: Number(r.amount_paise ?? 0),
        mentorAmountPaise: Number(r.mentor_amount_paise ?? 0),
        refundedPaise: Number(r.refunded_paise ?? 0),
        paidOutPaise: Number(r.paid_out_paise ?? 0),
        milestoneCount: Number(r.milestone_count ?? 0),
        deliveredCount: Number(r.delivered_count ?? 0),
        releasedTranches: ints(r.released_tranches),
        disputedTranches: ints(r.disputed_tranches),
        pendingCoMentors: Number(r.pending_co_mentors ?? 0),
        kycReady: r.kyc_ready === true,
        payoutsHeld: r.payouts_held === true,
      }));
    },

    // ── Reads ───────────────────────────────────────────────────────────
    async myInvoices(learnerId: string): Promise<Invoice[]> {
      const sb = await client();
      const { data } = await sb
        .from("invoices")
        .select("*")
        .eq("learner_id", learnerId)
        .order("issued_at", { ascending: false });
      return asRows<InvoiceRow>(data).map(toInvoice);
    },

    async invoice(invoiceId: string): Promise<Invoice | null> {
      const sb = await client();
      const { data } = await sb.from("invoices").select("*").eq("id", invoiceId).maybeSingle();
      const row = asRow<InvoiceRow>(data);
      return row ? toInvoice(row) : null;
    },

    async myPayouts(mentorId: string): Promise<Payout[]> {
      const sb = await client();
      const { data } = await sb
        .from("payouts")
        .select("*")
        .eq("mentor_id", mentorId)
        .order("created_at", { ascending: false });
      return asRows<PayoutRow>(data).map(toPayout);
    },

    async payoutById(payoutId: string): Promise<Payout | null> {
      const sb = await client();
      const { data } = await sb.from("payouts").select("*").eq("id", payoutId).maybeSingle();
      const row = asRow<PayoutRow>(data);
      return row ? toPayout(row) : null;
    },

    /** Service-role-only completion after the aggregator accepts a transfer. */
    async recordPayoutGatewaySuccess(input: {
      payoutId: string; gatewayPayoutId: string;
    }): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("record_payout_gateway_success", {
        p_payout_id: input.payoutId,
        p_gateway_payout_id: input.gatewayPayoutId,
      });
      assertOk(error);
    },

    async refundsFor(orderId: string): Promise<Refund[]> {
      const sb = await client();
      const { data } = await sb.from("refunds").select("*").eq("order_id", orderId);
      return asRows<RefundRow>(data).map((r) => ({
        id: r.id, orderId: r.order_id, amountPaise: r.amount_paise,
        reason: r.reason, status: r.status, gatewayRefundId: r.gateway_refund_id ?? null, createdAt: r.created_at,
        gatewaySubmitState: r.gateway_submit_state,
        gatewaySubmitAttempts: r.gateway_submit_attempts,
        gatewaySubmitMaxAttempts: r.gateway_submit_max_attempts,
        lastGatewaySubmitAt: r.last_gateway_submit_at ?? null,
        nextGatewaySubmitAt: r.next_gateway_submit_at ?? null,
        gatewaySubmitError: r.gateway_submit_error ?? null,
      }));
    },

    async requestPayoutOnboarding(note?: string | null): Promise<{ id: string; duplicate: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("request_payout_onboarding", { p_note: note ?? null });
      assertOk(error);
      const row = (data ?? {}) as Record<string, unknown>;
      return { id: String(row.id ?? ""), duplicate: row.duplicate === true };
    },

    async myPayoutOnboarding(): Promise<PayoutOnboardingRequest | null> {
      const sb = await client();
      const { data, error } = await sb.rpc("my_payout_onboarding_request", {});
      assertOk(error);
      const row = asRow<PayoutOnboardingRequestRow>(((data ?? []) as unknown[])[0] ?? null);
      return row ? toOnboarding(row) : null;
    },

    async adminListPayoutOnboarding(status: string | null = null, limit = 100): Promise<AdminPayoutOnboardingRequest[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_list_payout_onboarding", { p_status: status, p_limit: limit });
      assertOk(error);
      return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
        id: String(row.id ?? ""), mentorId: String(row.mentor_id ?? ""),
        mentorName: row.mentor_name == null ? null : String(row.mentor_name),
        mentorUsername: row.mentor_username == null ? null : String(row.mentor_username),
        status: String(row.status ?? "requested") as AdminPayoutOnboardingRequest["status"],
        provider: "razorpay", mentorNote: row.mentor_note == null ? null : String(row.mentor_note),
        operatorNote: row.operator_note == null ? null : String(row.operator_note),
        kycStatus: row.kyc_status == null ? null : String(row.kyc_status) as AdminPayoutOnboardingRequest["kycStatus"],
        requestedAt: String(row.requested_at ?? ""), updatedAt: String(row.updated_at ?? ""),
        resolvedAt: row.resolved_at == null ? null : String(row.resolved_at),
      }));
    },

    async adminResolvePayoutOnboarding(input: {
      requestId: string; action: "awaiting_provider" | "link" | "reject";
      gatewayAccountRef?: string | null; kycStatus?: "pending" | "verified" | "rejected" | null;
      note: string;
    }): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("admin_resolve_payout_onboarding", {
        p_request_id: input.requestId, p_action: input.action,
        p_gateway_account_ref: input.gatewayAccountRef ?? null,
        p_kyc_status: input.kycStatus ?? null, p_note: input.note,
      });
      assertOk(error);
    },

    async payoutAccount(userId: string): Promise<PayoutAccount | null> {
      const sb = await client();
      const { data } = await sb
        .from("payout_accounts").select("*").eq("user_id", userId).maybeSingle();
      const row = asRow<PayoutAccountRow>(data);
      return row
        ? {
            userId: row.user_id, gatewayAccountRef: row.gateway_account_ref,
            gateway: row.gateway, kycStatus: row.kyc_status, kycNote: row.kyc_note,
            payoutsHeld: row.payouts_held === true, holdReason: row.hold_reason,
          }
        : null;
    },
  };
}

export type PaymentsRepo = ReturnType<typeof paymentsRepo>;
