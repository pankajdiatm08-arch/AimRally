"use client";
import { terms } from "@/config/terminology";
import { useTerms } from "@/components/terminology/TerminologyProvider";
import type { LearnerCredentialEvidenceSource, LearnerCredentialVerificationMethod, LearnerCredentialVerificationStatus } from "@/lib/db";

type Props = {
  evidenceSource: LearnerCredentialEvidenceSource;
  verificationStatus: LearnerCredentialVerificationStatus;
  verificationMethod: LearnerCredentialVerificationMethod | null;
};

export function credentialTrustLabel({ evidenceSource, verificationStatus, verificationMethod }: Props, partnerLabel=terms.partner): string {
  if (verificationStatus === "rejected") return "Evidence not accepted";
  if (verificationStatus === "pending") return evidenceSource === "digilocker" ? "DigiLocker review pending" : "Review pending";
  if (verificationStatus === "verified") {
    if (verificationMethod === "digilocker_api") return "Verified through DigiLocker integration";
    if (verificationMethod === "digilocker_reference") return "DigiLocker reference reviewed";
    if (verificationMethod === "mentorpool" || evidenceSource === "mentorpool") return "Platform issued";
    if (verificationMethod === "partner_endorsement") return `${partnerLabel} endorsed`;
    return "Evidence reviewed";
  }
  if (evidenceSource === "external_link") return "External evidence — not verified";
  return "Self-declared";
}

/*
 * 9 Oct colour pass: the outcomes that matter are SOLID — verified leaf,
 * not accepted red. A pending review is information (the indigo tint, not
 * orange: orange is for things that expire or need your action), and a
 * self-declared or external item stays a plain chip. Whole class strings in
 * a lookup, never a built one, so Tailwind's scan keeps every rule.
 */
const STATUS_CHIP: Record<string, string> = {
  verified: "chip-success",
  rejected: "chip border-transparent bg-destructive text-destructive-foreground",
  pending: "chip-brand",
};

export default function CredentialBadge(props: Props) {
  const runtimeTerms=useTerms();
  const label = credentialTrustLabel(props,runtimeTerms.partner);
  const className = STATUS_CHIP[props.verificationStatus] ?? "chip";
  return <span className={`${className} shrink-0 py-1`}>{label}</span>;
}
