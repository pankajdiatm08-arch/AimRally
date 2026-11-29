/**
 * 306 — how a new Learning Partner joins, the per-track "proof required"
 * switch, and the checks a reviewer records (shown as badges).
 *
 * Every write is a security-definer RPC with its own scope check, reason
 * and audit row; this repository only maps names and shapes.
 */
import type { PartnerCheckKind, PartnerOnboardingMode } from "../types";
import { asRow, asRows, assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

export type PartnerCheckEvidence =
  | "admit_card" | "government_id" | "video_call" | "result_document"
  | "work_proof" | "certificate" | "degree" | "digilocker_link" | "other";

export type PartnerCheckRecord = {
  id: string;
  kind: PartnerCheckKind;
  evidence: PartnerCheckEvidence;
  note: string | null;
  checkedAt: string;
  revokedAt: string | null;
  revokeReason: string | null;
};

export type PendingPartnerApplication = {
  userId: string;
  fullName: string | null;
  username: string | null;
  phoneVerified: boolean;
  requestedAt: string | null;
  /** True when they also sent documents — then approve the submission instead. */
  hasSubmission: boolean;
};

const MODES: readonly PartnerOnboardingMode[] = ["documents", "approval", "instant"];

/** Anything unreadable is 'documents': the closed answer (rule 7). */
export function asPartnerOnboardingMode(value: unknown): PartnerOnboardingMode {
  return MODES.includes(value as PartnerOnboardingMode) ? (value as PartnerOnboardingMode) : "documents";
}

export function partnerOnboardingRepo(client: ClientGetter) {
  return {
    /** Never throws: an unreadable setting reads as 'documents'. */
    async mode(): Promise<PartnerOnboardingMode> {
      try {
        const sb = await client();
        const { data, error } = await sb.rpc("partner_onboarding_state", {});
        if (error) return "documents";
        return asPartnerOnboardingMode(asRow<Record<string, unknown>>(data)?.mode);
      } catch {
        return "documents";
      }
    },

    async setMode(mode: PartnerOnboardingMode, reason: string): Promise<{ mode: PartnerOnboardingMode; changed: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_set_partner_onboarding_mode", { p_mode: mode, p_reason: reason });
      assertOk(error);
      const r = asRow<Record<string, unknown>>(data) ?? {};
      return { mode: asPartnerOnboardingMode(r.mode), changed: r.changed === true };
    },

    /** Live tracks and whether teaching there needs proof (the admin switch). */
    async tracks(): Promise<Array<{ key: string; label: string; proofRequired: boolean }>> {
      const sb = await client();
      const { data, error } = await sb.from("verticals")
        .select("key, label, enabled, teaching_proof_required").eq("enabled", true).order("sort_order");
      assertOk(error);
      return asRows<Record<string, unknown>>(data).map((r) => ({
        key: String(r.key), label: String(r.label ?? r.key), proofRequired: r.teaching_proof_required === true,
      }));
    },

    async setTrackProof(key: string, required: boolean, reason: string): Promise<{ key: string; required: boolean; changed: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_set_track_teaching_proof", { p_key: key, p_required: required, p_reason: reason });
      assertOk(error);
      const r = asRow<Record<string, unknown>>(data) ?? {};
      return { key: String(r.key ?? key), required: r.teaching_proof_required === true, changed: r.changed === true };
    },

    async recordCheck(input: { userId: string; kind: PartnerCheckKind; evidence: PartnerCheckEvidence; note?: string | null }): Promise<{ id: string }> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_record_partner_check", {
        p_user_id: input.userId, p_kind: input.kind, p_evidence: input.evidence, p_note: input.note ?? null,
      });
      assertOk(error);
      return { id: String(asRow<Record<string, unknown>>(data)?.id ?? "") };
    },

    async revokeCheck(checkId: string, reason: string): Promise<{ changed: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_revoke_partner_check", { p_check_id: checkId, p_reason: reason });
      assertOk(error);
      return { changed: asRow<Record<string, unknown>>(data)?.changed === true };
    },

    async approveApplication(userId: string, note: string | null): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("admin_approve_partner_application", { p_user_id: userId, p_note: note });
      assertOk(error);
    },

    async pendingApplications(): Promise<PendingPartnerApplication[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_pending_partner_applications", {});
      assertOk(error);
      return asRows<Record<string, unknown>>(data).map((r) => ({
        userId: String(r.user_id),
        fullName: typeof r.full_name === "string" ? r.full_name : null,
        username: typeof r.username === "string" ? r.username : null,
        phoneVerified: r.phone_verified === true,
        requestedAt: typeof r.requested_at === "string" ? r.requested_at : null,
        hasSubmission: r.has_submission === true,
      }));
    },

    async checksFor(userId: string): Promise<PartnerCheckRecord[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_partner_checks", { p_user_id: userId });
      assertOk(error);
      return asRows<Record<string, unknown>>(data).map((r) => ({
        id: String(r.id),
        kind: r.kind as PartnerCheckKind,
        evidence: r.evidence as PartnerCheckEvidence,
        note: typeof r.note === "string" ? r.note : null,
        checkedAt: String(r.checked_at),
        revokedAt: typeof r.revoked_at === "string" ? r.revoked_at : null,
        revokeReason: typeof r.revoke_reason === "string" ? r.revoke_reason : null,
      }));
    },
  };
}

export type PartnerOnboardingRepo = ReturnType<typeof partnerOnboardingRepo>;
