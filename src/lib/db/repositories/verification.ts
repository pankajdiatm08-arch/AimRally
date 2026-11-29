/**
 * Mentor verification — submissions, their documents, and the admin
 * decision.
 *
 * The decision itself is NOT written from here. It goes through the
 * security-definer RPC `admin_review_verification`, because approving must
 * do five things atomically and none of them may be skippable from
 * application code:
 *
 *   1. ADD the mentor role membership — never replace the learner one
 *   2. set verified_title, which the database then makes immutable
 *   3. refuse a serving-government approval without an explicit
 *      acknowledgement
 *   4. write the audit row
 *   5. refuse approval until the applicant's profile phone is verified
 *
 * Documents are referenced by storage PATH, never URL. Admins read them
 * through short-lived signed URLs issued at request time.
 */
import type { IdentityFlagRow, ProfileRow, VerificationDocumentRow, VerificationSubmissionRow } from "../rows";
import type {
  IdentityFlag, ServiceStatus, VerificationDocument, VerificationStatus,
  VerificationSubmission, VerificationSubmissionDetail,
} from "../types";
import { asRow, asRows, assertOk, DataError, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

const toSubmission = (r: VerificationSubmissionRow): VerificationSubmission => ({
  id: r.id,
  userId: r.user_id,
  claimedTitle: r.claimed_title,
  exam: r.exam,
  stage: r.stage,
  verticalKey: r.vertical_key,
  serviceStatus: r.service_status,
  status: r.status,
  reviewerId: r.reviewer_id,
  reviewerNote: r.reviewer_note,
  conductAcknowledgedBy: r.conduct_acknowledged_by,
  conductAcknowledgedAt: r.conduct_acknowledged_at,
  reviewedAt: r.reviewed_at,
  createdAt: r.created_at,
});

const toDocument = (r: VerificationDocumentRow): VerificationDocument => ({
  id: r.id,
  submissionId: r.submission_id,
  kind: r.kind,
  storagePath: r.storage_path,
  sha256: r.sha256,
  uploadedAt: r.uploaded_at,
});

export function verificationRepo(client: ClientGetter) {
  async function documentsFor(submissionId: string): Promise<VerificationDocument[]> {
    const sb = await client();
    const { data } = await sb
      .from("verification_documents")
      .select("*")
      .eq("submission_id", submissionId)
      .order("uploaded_at");
    return asRows<VerificationDocumentRow>(data).map(toDocument);
  }

  /**
   * From `identity_flags` (030) — written automatically by
   * `trg_flag_document_reuse` on every document upload. Reads the trigger's
   * own verdict rather than re-deriving one in application code: a second,
   * hand-rolled check here previously treated a same-person-different-
   * domain reuse as "expected" and never surfaced it, which is the exact
   * case Feature 41 asks to flag (G5). The trigger already gets both cases
   * right; this only had to stop contradicting it.
   */
  async function identityFlagsFor(submissionId: string): Promise<IdentityFlag[]> {
    const sb = await client();
    const { data } = await sb
      .from("identity_flags")
      .select("id, kind, detail, status, created_at")
      .eq("submission_id", submissionId)
      .eq("status", "open")
      .order("created_at");
    return asRows<IdentityFlagRow>(data).map((r) => ({
      id: r.id,
      kind: (["document_reuse_other_person", "document_reuse_other_domain", "multiple_identities"] as string[])
        .includes(r.kind) ? (r.kind as IdentityFlag["kind"]) : "multiple_identities",
      detail: r.detail,
      status: r.status === "cleared" || r.status === "confirmed" ? r.status : "open",
      createdAt: r.created_at,
    }));
  }

  async function detail(
    submission: VerificationSubmission
  ): Promise<VerificationSubmissionDetail> {
    const sb = await client();
    const documents = await documentsFor(submission.id);
    const { data } = await sb
      .from("profiles")
      .select("id, full_name, email")
      .eq("id", submission.userId)
      .maybeSingle();
    const profile = asRow<Pick<ProfileRow, "full_name" | "email">>(data);

    return {
      ...submission,
      documents,
      applicant: profile ? { fullName: profile.full_name, email: profile.email } : null,
      identityFlags: await identityFlagsFor(submission.id),
    };
  }

  return {
    async submit(input: {
      id: string;
      userId: string;
      claimedTitle: string;
      exam: string;
      stage: string;
      verticalKey: string;
      serviceStatus: ServiceStatus;
      createdAt: string;
    }): Promise<VerificationSubmission> {
      const sb = await client();
      const { error } = await sb.from("verification_submissions").insert({
        id: input.id,
        created_at: input.createdAt,
        user_id: input.userId,
        claimed_title: input.claimedTitle,
        exam: input.exam,
        stage: input.stage,
        vertical_key: input.verticalKey,
        service_status: input.serviceStatus,
        status: "pending",
      });
      assertOk(error);

      const created = await this.get(input.id);
      if (!created) throw new DataError("INTERNAL_ERROR", "submission insert did not persist");
      return created;
    },

    async get(submissionId: string): Promise<VerificationSubmission | null> {
      const sb = await client();
      const { data } = await sb
        .from("verification_submissions")
        .select("*")
        .eq("id", submissionId)
        .maybeSingle();
      const row = asRow<VerificationSubmissionRow>(data);
      return row ? toSubmission(row) : null;
    },

    async detail(submissionId: string): Promise<VerificationSubmissionDetail | null> {
      const submission = await this.get(submissionId);
      return submission ? detail(submission) : null;
    },

    /** The applicant's own most recent submission. Drives the mentor dashboard. */
    async latestForUser(userId: string): Promise<VerificationSubmission | null> {
      const sb = await client();
      const { data } = await sb
        .from("verification_submissions")
        .select("*")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .range(0, 0);
      const rows = asRows<VerificationSubmissionRow>(data);
      return rows[0] ? toSubmission(rows[0]) : null;
    },

    async listByStatus(status: VerificationStatus): Promise<VerificationSubmissionDetail[]> {
      const sb = await client();
      const { data } = await sb
        .from("verification_submissions")
        .select("*")
        .eq("status", status)
        .order("created_at");
      const submissions = asRows<VerificationSubmissionRow>(data).map(toSubmission);
      return Promise.all(submissions.map(detail));
    },

    async addDocument(input: {
      submissionId: string;
      kind: VerificationDocument["kind"];
      storagePath: string;
      sha256: string | null;
    }): Promise<void> {
      const sb = await client();
      const { error } = await sb.from("verification_documents").insert({
        submission_id: input.submissionId,
        kind: input.kind,
        storage_path: input.storagePath,
        sha256: input.sha256,
        uploaded_at: new Date().toISOString(),
      });
      assertOk(error);
    },

    documents: documentsFor,

    /**
     * Mock-only mirror of `trg_flag_document_reuse` (030). Real Postgres
     * fires that trigger on every `verification_documents` insert
     * regardless of caller; the mock has no triggers at all, so nothing
     * ever populated `identity_flags` there until now. The caller (the
     * verification service) is responsible for only invoking this on the
     * mock driver — calling it against the real driver would double the
     * trigger's own flags.
     */
    async mirrorDocumentReuseFlag(input: {
      submissionId: string; userId: string; verticalKey: string; sha256: string | null;
    }): Promise<void> {
      if (!input.sha256) return;
      const sb = await client();

      const { data: docs } = await sb
        .from("verification_documents").select("submission_id, sha256")
        .eq("sha256", input.sha256);
      const others = asRows<{ submission_id: string; sha256: string | null }>(docs)
        .filter((d) => d.submission_id !== input.submissionId);
      if (others.length === 0) return;

      const { data: subs } = await sb
        .from("verification_submissions").select("id, user_id, vertical_key");
      const bySubmission = new Map(
        asRows<{ id: string; user_id: string; vertical_key: string }>(subs).map((s) => [s.id, s])
      );

      for (const o of others) {
        const owner = bySubmission.get(o.submission_id);
        if (!owner) continue;
        if (owner.user_id !== input.userId) {
          await sb.from("identity_flags").insert({
            submission_id: input.submissionId, user_id: input.userId,
            kind: "document_reuse_other_person",
            detail: "The same document hash was submitted by a different person.",
            status: "open", created_at: new Date().toISOString(),
          });
        } else if (owner.vertical_key !== input.verticalKey) {
          await sb.from("identity_flags").insert({
            submission_id: input.submissionId, user_id: input.userId,
            kind: "document_reuse_other_domain",
            detail: `The same document was already used for the ${owner.vertical_key} track.`,
            status: "open", created_at: new Date().toISOString(),
          });
        }
      }
    },

    /**
     * Approve or reject. Everything that matters happens inside the RPC so
     * the rules are the database's, not the route handler's.
     */
    async review(input: {
      submissionId: string;
      decision: "approve" | "reject";
      note: string;
      conductAcknowledged: boolean;
    }): Promise<{ status: VerificationStatus; verifiedTitle: string | null }> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_review_verification", {
        p_submission_id: input.submissionId,
        p_decision: input.decision,
        p_note: input.note,
        p_conduct_ack: input.conductAcknowledged,
      });
      assertOk(error);
      const result = (data ?? {}) as { status?: VerificationStatus; verified_title?: string | null };
      return {
        status: result.status ?? (input.decision === "approve" ? "approved" : "rejected"),
        verifiedTitle: result.verified_title ?? null,
      };
    },
  };
}

export type VerificationRepo = ReturnType<typeof verificationRepo>;
