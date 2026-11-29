/**
 * Learner credential wallet and public proof (migration 070).
 *
 * External URLs remain evidence, never an automatic verification. Public
 * projections come from security-definer RPCs that omit contact details and
 * reviewer notes. DigiLocker records are created only after explicit consent
 * and stay pending until a trusted provider or authorised reviewer confirms
 * the document.
 */
import type {
  AdminLearnerCredentialReview,
  AdminLearnerProfileLinkReview,
  LearnerCredential,
  LearnerCredentialEndorsementRequest,
  LearnerCredentialKind,
  LearnerCredentialProfile,
  LearnerProfileLink,
  LearnerProfileLinkKind,
  PublicLearnerCredential,
  PublicLearnerProfile,
  PublicLearnerProfileLink,
} from "../types";
import type { LearnerCredentialProfileRow } from "../rows";
import { asRow, assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;
type Raw = Record<string, unknown>;

const nullable = (value: unknown): string | null => value == null || value === "" ? null : String(value);

function credential(row: Raw): LearnerCredential {
  return {
    id: String(row.id ?? ""),
    kind: String(row.kind ?? "other") as LearnerCredential["kind"],
    title: String(row.title ?? ""),
    issuerName: String(row.issuer_name ?? ""),
    fieldOfStudy: nullable(row.field_of_study),
    resultSummary: nullable(row.result_summary),
    credentialId: nullable(row.credential_id),
    evidenceSource: String(row.evidence_source ?? "self_declared") as LearnerCredential["evidenceSource"],
    evidenceUrl: nullable(row.evidence_url),
    evidenceHost: nullable(row.evidence_host),
    startedOn: nullable(row.started_on),
    completedOn: nullable(row.completed_on),
    expiresOn: nullable(row.expires_on),
    instructorUserId: nullable(row.instructor_user_id),
    instructorName: nullable(row.instructor_name),
    durationMonths: row.duration_months == null ? null : Number(row.duration_months),
    publicEnabled: row.public_enabled === true,
    verificationStatus: String(row.verification_status ?? "self_declared") as LearnerCredential["verificationStatus"],
    verificationMethod: nullable(row.verification_method) as LearnerCredential["verificationMethod"],
    verifiedAt: nullable(row.verified_at),
    reviewerNote: nullable(row.reviewer_note),
    createdAt: String(row.created_at ?? ""),
    updatedAt: String(row.updated_at ?? ""),
  };
}

function publicCredential(row: Raw): PublicLearnerCredential {
  const full = credential({ ...row, public_enabled: true, reviewer_note: null, created_at: "", updated_at: "" });
  const { instructorUserId: _instructorUserId, publicEnabled: _publicEnabled,
    reviewerNote: _reviewerNote, createdAt: _createdAt, updatedAt: _updatedAt, ...safe } = full;
  return safe;
}

function profileLink(row: Raw): LearnerProfileLink {
  return {
    id: String(row.id ?? ""),
    kind: String(row.kind ?? "other") as LearnerProfileLinkKind,
    label: String(row.label ?? ""),
    url: String(row.url ?? ""),
    host: String(row.host ?? ""),
    publicEnabled: row.public_enabled === true,
    verificationStatus: String(row.verification_status ?? "self_declared") as LearnerProfileLink["verificationStatus"],
    verifiedAt: nullable(row.verified_at),
    reviewerNote: nullable(row.reviewer_note),
    createdAt: String(row.created_at ?? ""),
    updatedAt: String(row.updated_at ?? ""),
  };
}

function publicProfileLink(row: Raw): PublicLearnerProfileLink {
  const full = profileLink({ ...row, public_enabled: true, reviewer_note: null, created_at: "", updated_at: "" });
  const { publicEnabled: _publicEnabled, reviewerNote: _reviewerNote,
    createdAt: _createdAt, updatedAt: _updatedAt, ...safe } = full;
  return safe;
}

export function learnerCredentialsRepo(client: ClientGetter) {
  return {
    async profile(userId: string): Promise<LearnerCredentialProfile | null> {
      const sb = await client();
      const { data, error } = await sb.from("learner_credential_profiles")
        .select("user_id,headline,summary,public_enabled,created_at,updated_at")
        .eq("user_id", userId).maybeSingle();
      assertOk(error);
      const row = asRow<LearnerCredentialProfileRow>(data);
      return row ? {
        userId: row.user_id, headline: row.headline, summary: row.summary,
        publicEnabled: row.public_enabled, createdAt: row.created_at, updatedAt: row.updated_at,
      } : null;
    },

    async saveProfile(input: { headline?: string | null; summary?: string | null; publicEnabled: boolean }): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("upsert_learner_credential_profile", {
        p_headline: input.headline ?? null,
        p_summary: input.summary ?? null,
        p_public_enabled: input.publicEnabled,
      });
      assertOk(error);
    },

    async listMine(): Promise<LearnerCredential[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("my_learner_credentials", {});
      assertOk(error);
      return ((data ?? []) as Raw[]).map(credential);
    },

    async create(input: {
      kind: LearnerCredentialKind; title: string; issuerName: string;
      fieldOfStudy?: string | null; resultSummary?: string | null; credentialId?: string | null;
      evidenceUrl?: string | null; startedOn?: string | null; completedOn?: string | null;
      expiresOn?: string | null; instructorName?: string | null; durationMonths?: number | null;
      publicEnabled: boolean;
    }): Promise<{ id: string }> {
      const sb = await client();
      const { data, error } = await sb.rpc("create_learner_credential", {
        p_kind: input.kind, p_title: input.title, p_issuer_name: input.issuerName,
        p_field_of_study: input.fieldOfStudy ?? null, p_result_summary: input.resultSummary ?? null,
        p_credential_id: input.credentialId ?? null, p_evidence_url: input.evidenceUrl ?? null,
        p_started_on: input.startedOn ?? null, p_completed_on: input.completedOn ?? null,
        p_expires_on: input.expiresOn ?? null, p_instructor_name: input.instructorName ?? null,
        p_duration_months: input.durationMonths ?? null, p_public_enabled: input.publicEnabled,
      });
      assertOk(error);
      return { id: String(((data ?? {}) as Raw).id ?? "") };
    },

    async update(input: {
      id: string; title: string; issuerName: string; fieldOfStudy?: string | null;
      resultSummary?: string | null; credentialId?: string | null; evidenceUrl?: string | null;
      startedOn?: string | null; completedOn?: string | null; expiresOn?: string | null;
      instructorName?: string | null; durationMonths?: number | null; publicEnabled: boolean;
    }): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("update_learner_credential", {
        p_id: input.id, p_title: input.title, p_issuer_name: input.issuerName,
        p_field_of_study: input.fieldOfStudy ?? null, p_result_summary: input.resultSummary ?? null,
        p_credential_id: input.credentialId ?? null, p_evidence_url: input.evidenceUrl ?? null,
        p_started_on: input.startedOn ?? null, p_completed_on: input.completedOn ?? null,
        p_expires_on: input.expiresOn ?? null, p_instructor_name: input.instructorName ?? null,
        p_duration_months: input.durationMonths ?? null, p_public_enabled: input.publicEnabled,
      });
      assertOk(error);
    },

    async remove(id: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("delete_learner_credential", { p_id: id });
      assertOk(error);
    },

    async publicProfile(username: string): Promise<PublicLearnerProfile | null> {
      const sb = await client();
      const { data, error } = await sb.rpc("public_learner_profile", { p_username: username });
      assertOk(error);
      const row = ((data ?? []) as Raw[])[0];
      return row ? {
        username: String(row.username ?? ""), fullName: nullable(row.full_name),
        headline: nullable(row.headline), summary: nullable(row.summary),
        credentialCount: Number(row.credential_count ?? 0), verifiedCount: Number(row.verified_count ?? 0),
        joinedAt: String(row.joined_at ?? ""),
      } : null;
    },

    async publicCredentials(username: string): Promise<PublicLearnerCredential[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("public_learner_credentials", { p_username: username });
      assertOk(error);
      return ((data ?? []) as Raw[]).map(publicCredential);
    },

    async listLinksMine(): Promise<LearnerProfileLink[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("my_learner_profile_links", {});
      assertOk(error);
      return ((data ?? []) as Raw[]).map(profileLink);
    },

    async saveLink(input: {
      id?: string | null; kind: LearnerProfileLinkKind; label: string;
      url: string; publicEnabled: boolean;
    }): Promise<{ id: string }> {
      const sb = await client();
      const { data, error } = await sb.rpc("save_learner_profile_link", {
        p_id: input.id ?? null, p_kind: input.kind, p_label: input.label,
        p_url: input.url, p_public_enabled: input.publicEnabled,
      });
      assertOk(error);
      return { id: String(((data ?? {}) as Raw).id ?? "") };
    },

    async deleteLink(id: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("delete_learner_profile_link", { p_id: id });
      assertOk(error);
    },

    async publicLinks(username: string): Promise<PublicLearnerProfileLink[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("public_learner_profile_links", { p_username: username });
      assertOk(error);
      return ((data ?? []) as Raw[]).map(publicProfileLink);
    },

    async adminListLinks(status: string | null = "pending", limit = 100): Promise<AdminLearnerProfileLinkReview[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_list_learner_profile_links", {
        p_status: status, p_limit: limit,
      });
      assertOk(error);
      return ((data ?? []) as Raw[]).map((row) => ({
        id: String(row.id ?? ""), learnerId: String(row.learner_id ?? ""),
        learnerName: nullable(row.learner_name), learnerUsername: nullable(row.learner_username),
        kind: String(row.kind ?? "other") as LearnerProfileLinkKind,
        label: String(row.label ?? ""), url: String(row.url ?? ""), host: String(row.host ?? ""),
        verificationStatus: String(row.verification_status ?? "pending") as AdminLearnerProfileLinkReview["verificationStatus"],
        createdAt: String(row.created_at ?? ""),
      }));
    },

    async adminReviewLink(input: { linkId: string; decision: "approve" | "reject"; note: string }): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("admin_review_learner_profile_link", {
        p_link_id: input.linkId, p_decision: input.decision, p_note: input.note,
      });
      assertOk(error);
    },

    async requestEndorsement(input: { credentialId: string; partnerUsername: string; note?: string | null }): Promise<{ id: string; partnerId: string }> {
      const sb = await client();
      const { data, error } = await sb.rpc("request_credential_endorsement", {
        p_credential_id: input.credentialId,
        p_partner_username: input.partnerUsername,
        p_note: input.note ?? null,
      });
      assertOk(error);
      const row = (data ?? {}) as Raw;
      return { id: String(row.id ?? ""), partnerId: String(row.partner_id ?? "") };
    },

    async endorsementRequests(): Promise<LearnerCredentialEndorsementRequest[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("my_credential_endorsement_requests", {});
      assertOk(error);
      return ((data ?? []) as Raw[]).map((row) => ({
        id: String(row.id ?? ""), credentialId: String(row.credential_id ?? ""),
        learnerId: String(row.learner_id ?? ""), learnerName: nullable(row.learner_name),
        title: String(row.title ?? ""), issuerName: String(row.issuer_name ?? ""),
        startedOn: nullable(row.started_on), completedOn: nullable(row.completed_on),
        durationMonths: row.duration_months == null ? null : Number(row.duration_months),
        requestNote: nullable(row.request_note),
        status: String(row.status ?? "pending") as LearnerCredentialEndorsementRequest["status"],
        requestedAt: String(row.requested_at ?? ""),
      }));
    },

    async respondEndorsement(id: string, accept: boolean, note?: string | null): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("respond_credential_endorsement", {
        p_endorsement_id: id, p_accept: accept, p_note: note ?? null,
      });
      assertOk(error);
    },

    async submitDigiLocker(input: {
      kind: LearnerCredentialKind; title: string; issuerName: string; resultSummary?: string | null;
      credentialId?: string | null; documentUri: string; issuerId?: string | null;
      documentType?: string | null; completedOn?: string | null; publicEnabled: boolean;
    }): Promise<{ credentialId: string; requestId: string }> {
      const sb = await client();
      const { data, error } = await sb.rpc("submit_digilocker_credential", {
        p_kind: input.kind, p_title: input.title, p_issuer_name: input.issuerName,
        p_result_summary: input.resultSummary ?? null, p_credential_id: input.credentialId ?? null,
        p_document_uri: input.documentUri, p_issuer_id: input.issuerId ?? null,
        p_document_type: input.documentType ?? null, p_completed_on: input.completedOn ?? null,
        p_public_enabled: input.publicEnabled,
      });
      assertOk(error);
      const row = (data ?? {}) as Raw;
      return { credentialId: String(row.credential_id ?? ""), requestId: String(row.request_id ?? "") };
    },

    async adminList(status: string | null = "pending", limit = 100): Promise<AdminLearnerCredentialReview[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_list_learner_credentials", {
        p_status: status, p_limit: limit,
      });
      assertOk(error);
      return ((data ?? []) as Raw[]).map((row) => ({
        id: String(row.id ?? ""), learnerId: String(row.learner_id ?? ""),
        learnerName: nullable(row.learner_name), learnerUsername: nullable(row.learner_username),
        kind: String(row.kind ?? "other") as LearnerCredentialKind,
        title: String(row.title ?? ""), issuerName: String(row.issuer_name ?? ""),
        resultSummary: nullable(row.result_summary), credentialId: nullable(row.credential_id),
        evidenceSource: String(row.evidence_source ?? "self_declared") as AdminLearnerCredentialReview["evidenceSource"],
        evidenceUrl: nullable(row.evidence_url), documentUri: nullable(row.document_uri),
        verificationStatus: String(row.verification_status ?? "pending") as AdminLearnerCredentialReview["verificationStatus"],
        createdAt: String(row.created_at ?? ""),
      }));
    },

    async adminReview(input: { credentialId: string; decision: "approve" | "reject"; method: "manual" | "digilocker_reference"; note: string }): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("admin_review_learner_credential", {
        p_credential_id: input.credentialId, p_decision: input.decision,
        p_method: input.method, p_note: input.note,
      });
      assertOk(error);
    },
  };
}
