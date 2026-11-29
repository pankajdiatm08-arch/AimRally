import { brand } from "@/config/brand";
import { fail, failDisabled } from "@/lib/api/response";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import { absoluteUrl, siteUrl } from "@/lib/seo/site";

export const dynamic = "force-dynamic";

/**
 * An interoperability PREVIEW, not a signed OpenBadgeCredential.
 *
 * Open Badges 3.0 is a Verifiable Credentials profile. A conformant issuer
 * needs a supported cryptographic proof and 1EdTech conformance work; this
 * endpoint deliberately does neither and says so in both the payload and UI.
 * Keeping the mapping behind its own flag lets us evolve the metadata without
 * misrepresenting LearnRelay as a certified issuer.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ code: string }> }) {
  if (!(await isEnabled("enableSkillCredentialOpenBadgePreview"))) return failDisabled();
  const { code } = await ctx.params;
  const claim = await store().skillCredentials.verify(code);
  if (!claim) return fail("NOT_FOUND", "No such credential.", 404);
  if (!claim.valid) return fail("CREDENTIAL_REVOKED", "This credential has been revoked.", 410);

  const verifyUrl = absoluteUrl(`/credentials/skills/${encodeURIComponent(code)}`);
  const issuer = siteUrl().toString().replace(/\/$/, "");
  const candidate = {
    "@context": [
      "https://www.w3.org/ns/credentials/v2",
      "https://purl.imsglobal.org/spec/ob/v3p0/context-3.0.3.json",
    ],
    type: ["VerifiableCredential", "OpenBadgeCredential"],
    name: claim.skillName,
    issuer: { id: issuer, type: ["Profile"], name: brand.name },
    validFrom: claim.issuedAt,
    credentialSubject: {
      id: `${verifyUrl}#recipient`,
      type: ["AchievementSubject"],
      name: claim.learnerName,
      achievement: {
        id: `${verifyUrl}#achievement`,
        type: ["Achievement"],
        name: claim.skillName,
        description: claim.criteriaText,
        achievementType: "Assessment",
        criteria: { narrative: claim.criteriaText },
        fieldOfStudy: claim.verticalKey,
      },
      result: [{
        type: ["Result"],
        /*
         * ⚠️  THE OLD PRODUCT NAME WAS BAKED INTO A PUBLISHED BADGE.
         *
         *     This string is not internal copy: an Open Badge is handed to a
         *     third party to verify, and may be stored by whoever receives
         *     it. So a stale name here outlives the rename in places we do
         *     not control, and the badge asserts provenance from a product
         *     that no longer exists under that name — which is exactly the
         *     claim a verifier is relying on.
         */
        resultDescription: `Assessment score recorded by the ${brand.name} assessment system`,
        value: String(Math.round(claim.scoreBps / 100)),
        status: "Completed",
      }],
    },
    evidence: [{ id: claim.evidenceUrl, name: claim.projectTitle, description: claim.mentorEndorsement }],
    id: verifyUrl,
  };

  return Response.json({
    preview: true,
    standard: "Open Badges 3.0",
    warning: "Metadata mapping only. This payload has no cryptographic proof and is not a 1EdTech-certified OpenBadgeCredential.",
    credential: candidate,
  }, { headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
}
