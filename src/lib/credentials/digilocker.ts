/**
 * DigiLocker Requester integration boundary.
 *
 * The product may store a consented document reference and an administrator
 * may review it, but this module deliberately refuses to pretend that a URL
 * pasted by a learner is equivalent to a DigiLocker-verified document.
 * Automated fetch/OAuth is considered ready only when the operator has an
 * approved Requester account and all provider values below are present.
 */
export type DigiLockerReadiness = {
  configured: boolean;
  mode: "manual_review" | "approved_requester";
  missing: string[];
  callbackUrl: string | null;
};

const REQUIRED = [
  "DIGILOCKER_REQUESTER_CLIENT_ID",
  "DIGILOCKER_REQUESTER_CLIENT_SECRET",
  "DIGILOCKER_REDIRECT_URI",
] as const;

export function digiLockerReadiness(): DigiLockerReadiness {
  const missing = REQUIRED.filter((key) => !process.env[key]?.trim());
  return {
    configured: missing.length === 0,
    mode: missing.length === 0 ? "approved_requester" : "manual_review",
    missing: [...missing],
    callbackUrl: process.env.DIGILOCKER_REDIRECT_URI?.trim() || null,
  };
}
