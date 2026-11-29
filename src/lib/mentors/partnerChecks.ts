/**
 * 306 — the words for what a reviewer checked about a Learning Partner.
 * One place, so the profile badge, the review screen and the join page
 * cannot drift. A badge names what was checked, never the document.
 */
import type { PartnerCheckKind, PartnerOnboardingMode } from "@/lib/db/types";
import type { PartnerCheckEvidence } from "@/lib/db/repositories/partnerOnboarding";

export const PARTNER_CHECK_LABEL: Record<PartnerCheckKind, string> = {
  identity: "Identity checked",
  result: "Result checked",
  work_experience: "Work experience checked",
  certification: "Certification checked",
  qualification: "Qualification checked",
};

export const PARTNER_CHECK_KINDS = Object.keys(PARTNER_CHECK_LABEL) as PartnerCheckKind[];

export const PARTNER_EVIDENCE_LABEL: Record<PartnerCheckEvidence, string> = {
  admit_card: "Exam admit card / hall ticket",
  government_id: "Government photo ID",
  video_call: "Video call with our team",
  result_document: "Result / marksheet",
  work_proof: "Offer letter, employee ID or payslip",
  certificate: "Certificate",
  degree: "Degree or registration certificate",
  digilocker_link: "DigiLocker document",
  other: "Other evidence",
};

export const PARTNER_EVIDENCE = Object.keys(PARTNER_EVIDENCE_LABEL) as PartnerCheckEvidence[];

export const PARTNER_ONBOARDING_LABEL: Record<PartnerOnboardingMode, string> = {
  documents: "Documents — a reviewer approves a document submission (today's rule)",
  approval: "Approval — you tap Approve; no documents needed",
  instant: "Instant — a phone-verified person can teach straight away",
};
