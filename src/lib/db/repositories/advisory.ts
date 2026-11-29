/**
 * Private career and onboarding advisory (migration 052).
 *
 * The public-facing term is Learning Partner / Industry Advisor. Internal
 * database names keep `mentor` for compatibility with the existing role,
 * verification, payout and attendance model.
 */
import type { AdvisoryRequest } from "../types";
import { assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

function toRequest(row: Record<string, unknown>): AdvisoryRequest {
  return {
    id: String(row.id),
    learnerId: String(row.learner_id),
    learnerName: row.learner_name == null ? null : String(row.learner_name),
    preferredPartnerId: row.preferred_partner_id == null ? null : String(row.preferred_partner_id),
    preferredPartnerName: row.preferred_partner_name == null ? null : String(row.preferred_partner_name),
    acceptedBy: row.accepted_by == null ? null : String(row.accepted_by),
    acceptedPartnerName: row.accepted_partner_name == null ? null : String(row.accepted_partner_name),
    sessionId: row.session_id == null ? null : String(row.session_id),
    kind: String(row.kind) as AdvisoryRequest["kind"],
    title: String(row.title),
    goal: String(row.goal),
    contextSummary: row.context_summary == null ? null : String(row.context_summary),
    joiningDate: row.joining_date == null ? null : String(row.joining_date),
    desiredStartAt: row.desired_start_at == null ? null : String(row.desired_start_at),
    timezone: String(row.timezone),
    language: String(row.language) as AdvisoryRequest["language"],
    mode: String(row.mode) as AdvisoryRequest["mode"],
    durationMinutes: Number(row.duration_minutes ?? 45),
    budgetMaxPaise: Number(row.budget_max_paise ?? 0),
    visibility: String(row.visibility) as AdvisoryRequest["visibility"],
    partnerNote: row.partner_note == null ? null : String(row.partner_note),
    status: String(row.status) as AdvisoryRequest["status"],
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function advisoryRepo(client: ClientGetter) {
  return {
    async listMine(): Promise<AdvisoryRequest[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("advisory_requests_for_current_user", {});
      assertOk(error);
      return ((data ?? []) as Record<string, unknown>[]).map(toRequest);
    },

    async get(id: string): Promise<AdvisoryRequest | null> {
      return (await this.listMine()).find((request) => request.id === id) ?? null;
    },

    async create(input: {
      kind: AdvisoryRequest["kind"];
      title: string;
      goal: string;
      contextSummary: string | null;
      preferredPartnerId: string | null;
      joiningDate: string | null;
      desiredStartAt: string | null;
      timezone: string;
      language: AdvisoryRequest["language"];
      mode: AdvisoryRequest["mode"];
      durationMinutes: number;
      budgetMaxPaise: number;
      visibility: AdvisoryRequest["visibility"];
      confidentialityAcknowledged: boolean;
    }): Promise<string> {
      const sb = await client();
      const { data, error } = await sb.rpc("create_advisory_request", {
        p_kind: input.kind,
        p_title: input.title,
        p_goal: input.goal,
        p_context_summary: input.contextSummary,
        p_preferred_partner_id: input.preferredPartnerId,
        p_joining_date: input.joiningDate,
        p_desired_start_at: input.desiredStartAt,
        p_timezone: input.timezone,
        p_language: input.language,
        p_mode: input.mode,
        p_duration_minutes: input.durationMinutes,
        p_budget_max_paise: input.budgetMaxPaise,
        p_visibility: input.visibility,
        p_confidentiality_ack: input.confidentialityAcknowledged,
      });
      assertOk(error);
      return String(data ?? "");
    },

    async accept(input: {
      requestId: string;
      scheduledAt: string;
      pricePaise: number;
      partnerNote: string | null;
    }): Promise<{ requestId: string; sessionId: string; learnerId: string; pricePaise: number }> {
      const sb = await client();
      const { data, error } = await sb.rpc("accept_advisory_request", {
        p_request_id: input.requestId,
        p_scheduled_at: input.scheduledAt,
        p_price_paise: input.pricePaise,
        p_partner_note: input.partnerNote,
      });
      assertOk(error);
      const row = (data ?? {}) as Record<string, unknown>;
      return {
        requestId: String(row.request_id ?? input.requestId),
        sessionId: String(row.session_id ?? ""),
        learnerId: String(row.learner_id ?? ""),
        pricePaise: Number(row.price_paise ?? input.pricePaise),
      };
    },

    async decline(requestId: string, note: string | null): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("decline_advisory_request", {
        p_request_id: requestId,
        p_note: note,
      });
      assertOk(error);
    },

    async cancel(requestId: string, reason: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("cancel_advisory_request", {
        p_request_id: requestId,
        p_reason: reason,
      });
      assertOk(error);
    },
  };
}
