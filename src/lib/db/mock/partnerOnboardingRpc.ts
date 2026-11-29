/**
 * ═══════════════════════════════════════════════════════════════════════
 *  Mock mirror of migration 306 — how a new tutor joins, the per-track
 *  "proof required" switch, and the badges a reviewer records
 * ═══════════════════════════════════════════════════════════════════════
 *  Its own module, as 265/267/283's are: rpc.ts routes here and is edited
 *  by several people at once. Same codes, same order and same words as the
 *  SQL; where the two differ the SQL is authoritative.
 */
import { randomUUID } from "crypto";
import type { MockStore, Row } from "./store";

type RpcResult = { data: unknown; error: { message: string } | null };

const fail = (message: string): RpcResult => ({ data: null, error: { message } });
const ok = (data: unknown): RpcResult => ({ data, error: null });
const nowIso = (): string => new Date().toISOString();

export type PartnerOnboardingMode = "documents" | "approval" | "instant";
const MODES: readonly PartnerOnboardingMode[] = ["documents", "approval", "instant"];
const CHECK_KINDS = ["identity", "result", "work_experience", "certification", "qualification"] as const;
const EVIDENCE = [
  "admit_card", "government_id", "video_call", "result_document",
  "work_proof", "certificate", "degree", "digilocker_link", "other",
] as const;

/** Document kind on a submission → the badge its approval records (306 §6). */
const DOC_TO_CHECK: Record<string, { kind: string; evidence: string }> = {
  result: { kind: "result", evidence: "result_document" },
  government_id: { kind: "identity", evidence: "government_id" },
  admit_card: { kind: "identity", evidence: "admit_card" },
  work_proof: { kind: "work_experience", evidence: "work_proof" },
  certificate: { kind: "certification", evidence: "certificate" },
  degree: { kind: "qualification", evidence: "degree" },
};

export type PartnerOnboardingHelpers = {
  writeAudit: (entry: Row) => void;
  /** Mirrors `require_scope`: an error to return, or null when permitted. */
  requireScope: (scope: string) => RpcResult | null;
  isAdmin: () => boolean;
};

export const PARTNER_ONBOARDING_RPCS = new Set([
  "partner_onboarding_state", "admin_set_partner_onboarding_mode", "admin_set_track_teaching_proof",
  "admin_record_partner_check", "admin_revoke_partner_check", "admin_approve_partner_application",
  "admin_pending_partner_applications", "admin_partner_checks",
]);

/** Mirrors `partner_onboarding_mode()`: a missing row is 'documents' — closed, never open. */
export function partnerOnboardingModeMock(store: MockStore): PartnerOnboardingMode {
  const mode = store.rows("partner_onboarding_settings").find((r) => r.id === true)?.mode;
  return MODES.includes(mode as PartnerOnboardingMode) ? (mode as PartnerOnboardingMode) : "documents";
}

/** Mirrors `partner_teaching_needs_proof(domain)`. */
export function partnerTeachingNeedsProofMock(store: MockStore, domain: string): boolean {
  if (domain === "general") return false;
  if (partnerOnboardingModeMock(store) === "documents") return true;
  return store.rows("verticals").find((v) => v.key === domain)?.teaching_proof_required === true;
}

/** Mirrors `partner_check_kinds(uid)`: the live kinds, sorted. */
export function partnerCheckKindsMock(store: MockStore, userId: string): string[] {
  return store.rows("partner_checks")
    .filter((c) => c.user_id === userId && c.revoked_at == null)
    .map((c) => String(c.kind))
    .sort();
}

/** 306 §6: approving a document submission records one badge per kind of document in it. */
export function recordChecksFromSubmissionMock(store: MockStore, submissionId: string, userId: string, reviewerId: string): void {
  const checks = store.rows("partner_checks");
  const seen = new Set<string>();
  const docs = store.rows("verification_documents")
    .filter((d) => d.submission_id === submissionId)
    .map((d) => DOC_TO_CHECK[String(d.kind)])
    .filter((m): m is { kind: string; evidence: string } => Boolean(m))
    .sort((a, b) => a.kind.localeCompare(b.kind) || a.evidence.localeCompare(b.evidence));
  for (const m of docs) {
    if (seen.has(m.kind)) continue;
    seen.add(m.kind);
    if (checks.some((c) => c.user_id === userId && c.kind === m.kind && c.revoked_at == null)) continue;
    checks.push({
      id: randomUUID(), user_id: userId, kind: m.kind, evidence: m.evidence,
      note: "recorded on approving the submission", checked_by: reviewerId, checked_at: nowIso(),
      revoked_at: null, revoked_by: null, revoke_reason: null,
    });
  }
  store.persist("partner_checks");
}

function reasonOf(value: unknown): string | null {
  const s = String(value ?? "").trim();
  return s === "" ? null : s;
}

export function partnerOnboardingRpcMock(
  store: MockStore,
  name: string,
  params: Record<string, unknown>,
  uid: string | null,
  h: PartnerOnboardingHelpers,
): RpcResult {
  switch (name) {
    case "partner_onboarding_state":
      return ok({ mode: partnerOnboardingModeMock(store) });

    case "admin_set_partner_onboarding_mode": {
      const denied = h.requireScope("platform");
      if (denied) return denied;
      const mode = String(params.p_mode ?? "") as PartnerOnboardingMode;
      if (!MODES.includes(mode)) return fail("VALIDATION_FAILED: choose documents, approval or instant");
      const reason = reasonOf(params.p_reason);
      if (!reason || reason.length < 3) return fail("REASON_REQUIRED: say why new tutors should join differently");
      if (reason.length > 500) return fail("VALIDATION_FAILED: a reason is at most 500 characters");
      const rows = store.rows("partner_onboarding_settings");
      let row = rows.find((r) => r.id === true);
      if (!row) {
        row = { id: true, mode: "documents", updated_by: null, updated_at: nowIso() };
        rows.push(row);
      }
      const previous = partnerOnboardingModeMock(store);
      if (previous === mode) return ok({ mode, previous, changed: false });
      Object.assign(row, { mode, updated_by: uid, updated_at: nowIso() });
      store.persist("partner_onboarding_settings");
      h.writeAudit({
        actor_id: uid, actor_role: "admin", action: "partner_onboarding.mode_set",
        entity_type: "partner_onboarding_settings", entity_id: "mode", reason,
        metadata: { before: previous, after: mode },
      });
      return ok({ mode, previous, changed: true });
    }

    case "admin_set_track_teaching_proof": {
      const denied = h.requireScope("platform");
      if (denied) return denied;
      if (typeof params.p_required !== "boolean") return fail("VALIDATION_FAILED: say whether proof is required");
      const reason = reasonOf(params.p_reason);
      if (!reason || reason.length < 3) return fail("REASON_REQUIRED: say why this track's rule is changing");
      if (reason.length > 500) return fail("VALIDATION_FAILED: a reason is at most 500 characters");
      const key = String(params.p_key ?? "");
      const track = store.rows("verticals").find((v) => v.key === key);
      if (!track) return fail("NOT_FOUND: no such track");
      if (key === "general" && params.p_required) return fail("VALIDATION_FAILED: the general track is open by definition");
      const before = track.teaching_proof_required === true;
      if (before === params.p_required) return ok({ key, teaching_proof_required: before, changed: false });
      track.teaching_proof_required = params.p_required;
      store.persist("verticals");
      h.writeAudit({
        actor_id: uid, actor_role: "admin", action: "track.teaching_proof_set",
        entity_type: "vertical", entity_id: key, reason, metadata: { before, after: params.p_required },
      });
      return ok({ key, teaching_proof_required: params.p_required, changed: true });
    }

    case "admin_record_partner_check": {
      if (!h.isAdmin()) return fail("FORBIDDEN");
      const denied = h.requireScope("verification");
      if (denied) return denied;
      const kind = String(params.p_kind ?? "");
      const evidence = String(params.p_evidence ?? "");
      if (!(CHECK_KINDS as readonly string[]).includes(kind)) return fail("VALIDATION_FAILED: unknown check");
      if (!(EVIDENCE as readonly string[]).includes(evidence)) return fail("VALIDATION_FAILED: unknown evidence");
      const note = reasonOf(params.p_note);
      if (note && note.length > 500) return fail("VALIDATION_FAILED: a note is at most 500 characters");
      const userId = String(params.p_user_id ?? "");
      if (!store.rows("profiles").some((p) => p.id === userId)) return fail("NOT_FOUND: no such person");
      if (userId === uid) return fail("SELF_REVIEW");
      const checks = store.rows("partner_checks");
      for (const c of checks) {
        if (c.user_id === userId && c.kind === kind && c.revoked_at == null) {
          Object.assign(c, { revoked_at: nowIso(), revoked_by: uid, revoke_reason: "replaced by a newer check" });
        }
      }
      const id = randomUUID();
      checks.push({
        id, user_id: userId, kind, evidence, note, checked_by: uid, checked_at: nowIso(),
        revoked_at: null, revoked_by: null, revoke_reason: null,
      });
      store.persist("partner_checks");
      h.writeAudit({
        actor_id: uid, actor_role: "admin", action: "partner_check.recorded",
        entity_type: "profile", entity_id: userId, metadata: { check_id: id, kind, evidence },
      });
      return ok({ id, kind, evidence });
    }

    case "admin_revoke_partner_check": {
      if (!h.isAdmin()) return fail("FORBIDDEN");
      const denied = h.requireScope("verification");
      if (denied) return denied;
      const reason = reasonOf(params.p_reason);
      if (!reason || reason.length < 3) return fail("REASON_REQUIRED: say why this check is withdrawn");
      if (reason.length > 500) return fail("VALIDATION_FAILED: a reason is at most 500 characters");
      const id = String(params.p_check_id ?? "");
      const row = store.rows("partner_checks").find((c) => c.id === id);
      if (!row) return fail("NOT_FOUND: no such check");
      if (row.revoked_at != null) return ok({ id, revoked: true, changed: false });
      if (row.user_id === uid) return fail("SELF_REVIEW");
      Object.assign(row, { revoked_at: nowIso(), revoked_by: uid, revoke_reason: reason });
      store.persist("partner_checks");
      h.writeAudit({
        actor_id: uid, actor_role: "admin", action: "partner_check.revoked",
        entity_type: "profile", entity_id: String(row.user_id), reason, metadata: { check_id: id, kind: row.kind },
      });
      return ok({ id, revoked: true, changed: true });
    }

    case "admin_approve_partner_application": {
      if (!h.isAdmin()) return fail("FORBIDDEN");
      const denied = h.requireScope("verification");
      if (denied) return denied;
      if (partnerOnboardingModeMock(store) === "documents") {
        return fail("CONFLICT: new tutors join with documents right now - approve their submission, or change how new tutors join");
      }
      const userId = String(params.p_user_id ?? "");
      if (userId === uid) return fail("SELF_REVIEW");
      const note = reasonOf(params.p_note);
      if (note && note.length > 500) return fail("VALIDATION_FAILED: a note is at most 500 characters");
      const pending = store.rows("role_memberships")
        .find((r) => r.user_id === userId && r.role === "mentor" && r.status === "pending");
      if (!pending) return fail("NOT_FOUND: no pending application from this person");
      if (store.rows("profiles").find((p) => p.id === userId)?.phone_verified !== true) {
        return fail("PHONE_VERIFICATION_REQUIRED");
      }
      Object.assign(pending, {
        status: "active", granted_by: uid, onboarded_at: pending.onboarded_at ?? nowIso(),
        status_reason: "application approved (306)", updated_at: nowIso(),
      });
      store.persist("role_memberships");
      if (!store.rows("mentor_profiles").some((m) => m.user_id === userId)) {
        store.rows("mentor_profiles").push({ user_id: userId });
        store.persist("mentor_profiles");
      }
      h.writeAudit({
        actor_id: uid, actor_role: "admin", action: "role.application_approved",
        entity_type: "role_membership", entity_id: `${userId}:mentor`, reason: note,
        metadata: { mode: partnerOnboardingModeMock(store) },
      });
      return ok({ user_id: userId, role: "mentor", status: "active" });
    }

    case "admin_pending_partner_applications": {
      if (!h.isAdmin()) return fail("FORBIDDEN");
      const denied = h.requireScope("verification");
      if (denied) return denied;
      const profiles = store.rows("profiles");
      const rows = store.rows("role_memberships")
        .filter((r) => r.role === "mentor" && r.status === "pending")
        .sort((a, b) => String(a.updated_at ?? "").localeCompare(String(b.updated_at ?? "")))
        .slice(0, 200)
        .map((r) => {
          const p = profiles.find((x) => x.id === r.user_id);
          return {
            user_id: r.user_id, full_name: p?.full_name ?? null, username: p?.username ?? null,
            phone_verified: p?.phone_verified === true, requested_at: r.updated_at ?? null,
            has_submission: store.rows("verification_submissions")
              .some((s) => s.user_id === r.user_id && s.status === "pending"),
          };
        });
      return ok(rows);
    }

    case "admin_partner_checks": {
      if (!h.isAdmin()) return fail("FORBIDDEN");
      const denied = h.requireScope("verification");
      if (denied) return denied;
      const userId = String(params.p_user_id ?? "");
      return ok(store.rows("partner_checks")
        .filter((c) => c.user_id === userId)
        .sort((a, b) => String(b.checked_at).localeCompare(String(a.checked_at)))
        .map((c) => ({
          id: c.id, kind: c.kind, evidence: c.evidence, note: c.note ?? null,
          checked_at: c.checked_at, revoked_at: c.revoked_at ?? null, revoke_reason: c.revoke_reason ?? null,
        })));
    }

    default:
      return fail(`UNKNOWN_RPC: ${name}`);
  }
}
