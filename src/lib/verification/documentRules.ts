/**
 * 306 — which documents a verification submission must carry.
 *
 * In 'documents' mode the submission IS the way in, so it needs a result
 * and an identity proof (a government ID or the exam's admit card, which
 * carries the same name and roll number as the result). In 'approval' and
 * 'instant' modes nobody needs documents to teach; a submission only earns
 * badges, so any one document is enough.
 */
import type { PartnerOnboardingMode } from "@/lib/db/types";

export type VerificationDocKind =
  | "result" | "government_id" | "sanction_letter" | "admit_card" | "work_proof" | "certificate" | "degree";

export const IDENTITY_DOC_KINDS: readonly VerificationDocKind[] = ["government_id", "admit_card"];

/** Null when acceptable; otherwise the sentence the applicant is shown. */
export function verificationDocumentsRefusal(mode: PartnerOnboardingMode, kinds: readonly VerificationDocKind[]): string | null {
  if (!kinds.some((k) => k !== "sanction_letter")) return "Add at least one document to check.";
  if (mode !== "documents") return null;
  const hasResult = kinds.includes("result");
  const hasIdentity = kinds.some((k) => IDENTITY_DOC_KINDS.includes(k));
  if (!hasResult || !hasIdentity) {
    return "Add your result and an identity proof (a government ID or the exam's admit card).";
  }
  return null;
}
