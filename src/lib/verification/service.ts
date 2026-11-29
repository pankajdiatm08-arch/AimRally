/**
 * ═══════════════════════════════════════════════════════════════════════
 *  MENTOR VERIFICATION SERVICE
 * ═══════════════════════════════════════════════════════════════════════
 *  The rule this whole file exists to protect: approving a mentor ADDS the
 *  mentor role. The learner membership, learner_profiles and
 *  learner_interests are never read here, let alone written — the same
 *  human keeps preparing for their next exam while mentoring the last one.
 *
 *  The decision itself happens inside admin_review_verification() in
 *  Postgres. This layer only decides what to notify and what to show.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { randomUUID } from "crypto";
import { store, DataError } from "@/lib/db";
import type {
  ServiceStatus, VerificationSubmission, VerificationSubmissionDetail,
} from "@/lib/db";
import { isVerticalEnabled } from "@/lib/config/flags";
import { notify } from "@/lib/notifications/service";
import { SIGNED_URL_TTL_SECONDS, storage } from "@/lib/storage";
import { verificationDocumentsRefusal, type VerificationDocKind } from "./documentRules";

export type SubmittedDocument = {
  kind: VerificationDocKind;
  storagePath: string;
  sha256?: string;
};

/**
 * Create a submission and attach its documents.
 *
 * Also puts the mentor membership into `pending` if it is not already —
 * so the role switcher shows "Verification in progress" rather than
 * nothing, and so the applicant cannot publish anything yet.
 */
export async function submitVerification(input: {
  userId: string;
  claimedTitle: string;
  exam: string;
  stage: string;
  verticalKey: string;
  serviceStatus: ServiceStatus;
  documents: SubmittedDocument[];
}): Promise<VerificationSubmission> {
  if (!(await isVerticalEnabled(input.verticalKey))) {
    throw new DataError("VERTICAL_DORMANT", `${input.verticalKey} is not currently available`);
  }

  const data = store();

  // A verification submission creates a pending mentor application below.
  // Check the prerequisite before any submission/document write, rather than
  // letting the shared role RPC refuse after a person has uploaded evidence.
  const profile = await data.identity.getProfile(input.userId);
  if (!profile?.phoneVerified) {
    throw new DataError("PHONE_VERIFICATION_REQUIRED");
  }

  const existing = await data.verification.latestForUser(input.userId);
  if (existing?.status === "pending") {
    throw new DataError("CONFLICT", "You already have a submission awaiting review");
  }

  // 306: which documents are required follows how tutors join right now.
  const refusal = verificationDocumentsRefusal(
    await data.partnerOnboarding.mode(),
    input.documents.map((d) => d.kind),
  );
  if (refusal) throw new DataError("VALIDATION_FAILED", refusal);

  // Serving government staff may need prior sanction; the letter is the
  // evidence a reviewer acknowledges against.
  if (input.serviceStatus === "serving" &&
      !input.documents.some((d) => d.kind === "sanction_letter")) {
    // Not fatal — some states issue nothing in writing — but the reviewer
    // must see that it is missing, so it is recorded rather than blocked.
    console.info(`[verification] serving submission for ${input.userId} has no sanction letter`);
  }

  const id = randomUUID();
  const submission = await data.verification.submit({
    id,
    userId: input.userId,
    claimedTitle: input.claimedTitle,
    exam: input.exam,
    stage: input.stage,
    verticalKey: input.verticalKey,
    serviceStatus: input.serviceStatus,
    createdAt: new Date().toISOString(),
  });

  for (const doc of input.documents) {
    await data.verification.addDocument({
      submissionId: id,
      kind: doc.kind,
      storagePath: doc.storagePath,
      sha256: doc.sha256 ?? null,
    });

    // ⚠️  MOCK ONLY. Real Postgres flags document reuse via a trigger
    //     (`trg_flag_document_reuse`, 030) that fires on this exact insert
    //     regardless of caller. The mock has no triggers, so without this
    //     call `identity_flags` would never populate offline — running
    //     this against the real driver too would double the trigger's own
    //     rows.
    if (data.driver === "mock") {
      await data.verification.mirrorDocumentReuseFlag({
        submissionId: id, userId: input.userId,
        verticalKey: input.verticalKey, sha256: doc.sha256 ?? null,
      });
    }
  }

  // Pending, never active. Only a review activates the role.
  try {
    await data.identity.requestMentorRole();
  } catch (e) {
    // ROLE_ALREADY_REQUESTED just means they applied before — expected on
    // a resubmission, and not a reason to lose the submission.
    if (!(e instanceof DataError) || e.code !== "ROLE_ALREADY_REQUESTED") throw e;
  }

  await data.identity.upsertMentorProfile(input.userId, {
    domain: input.verticalKey,
    serviceStatus: input.serviceStatus,
  });

  return submission;
}

export async function reviewVerification(input: {
  submissionId: string;
  decision: "approve" | "reject";
  note: string;
  conductAcknowledged: boolean;
}): Promise<{ status: string; verifiedTitle: string | null }> {
  const data = store();

  const submission = await data.verification.get(input.submissionId);
  if (!submission) throw new DataError("NOT_FOUND", "no such submission");

  // Fail closed before the RPC too, so the UI gets the specific message
  // rather than a generic database exception.
  if (submission.serviceStatus === "serving" &&
      input.decision === "approve" &&
      !input.conductAcknowledged) {
    throw new DataError("ACKNOWLEDGEMENT_REQUIRED");
  }

  const result = await data.verification.review(input);

  await notify({
    userId: submission.userId,
    eventType: input.decision === "approve" ? "verification_approved" : "verification_rejected",
    entityId: submission.id,
    payload: {
      verifiedTitle: result.verifiedTitle,
      reviewerNote: input.note,
      claimedTitle: submission.claimedTitle,
    },
  });

  return result;
}

/**
 * Queue entries with a short-lived signed URL per document. The URL is
 * generated per request and never stored — a reviewer's link stops working
 * on its own, which a stored URL never would.
 */
export type ReviewableSubmission = VerificationSubmissionDetail & {
  documentLinks: { kind: string; url: string }[];
  requiresConductAcknowledgement: boolean;
};

export async function listReviewQueue(
  status: "pending" | "approved" | "rejected" = "pending"
): Promise<ReviewableSubmission[]> {
  const submissions = await store().verification.listByStatus(status);
  const bucket = storage();

  return Promise.all(
    submissions.map(async (s) => ({
      ...s,
      requiresConductAcknowledgement: s.serviceStatus === "serving",
      documentLinks: await Promise.all(
        s.documents.map(async (d) => ({
          kind: d.kind,
          url: await bucket.signedUrl(d.storagePath, SIGNED_URL_TTL_SECONDS).catch(() => ""),
        }))
      ),
    }))
  );
}
