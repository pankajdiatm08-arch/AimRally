import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { mentorBioSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { describeFindings, scanForOffPlatformContact } from "@/lib/sessions/contentScan";

export const dynamic = "force-dynamic";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A PARTNER'S OWN BIO
 * ═══════════════════════════════════════════════════════════════════════
 *  The gap this closes: `GET /api/me` returned `displayTitle`, `domain` and
 *  `serviceStatus`, but nothing in the product could WRITE any of them, and
 *  `patchMeSchema` covered only username / name / language / timezone. So a
 *  verified partner could not write the paragraph that their public profile
 *  page leads with — the one thing that turns a verified title into a reason
 *  to book.
 *
 *  Only the bio. See `mentorBioSchema` for why the other three fields are a
 *  verification decision rather than a form field.
 */

/**
 * The partner's own bio, current headline track, and every track they have
 * proved — so the form can offer the switch without inventing options.
 */
export async function GET() {
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  try {
    const data = store();
    const [profile, credentials] = await Promise.all([
      data.identity.getMentorProfile(guard.identity.userId),
      data.topics.credentialsOf(guard.identity.userId),
    ]);
    return ok({
      bio: profile?.bio ?? "",
      primaryDomain: profile?.domain ?? null,
      // Only tracks with a credential. A partner who has proved one track
      // sees no switch at all, which is the honest empty state.
      verifiedDomains: credentials.map((c) => ({
        domain: c.domain,
        verifiedTitle: c.verifiedTitle,
      })),
    });
  } catch (e) {
    return failFromError(e);
  }
}

/**
 * Replace the bio.
 *
 * ⚠️  CONTENT-SCANNED BEFORE IT IS STORED, NOT AFTER.
 *
 *     A bio is the most attractive place in the product to park a UPI
 *     handle or a phone number: it is prose, it is public, and it sits
 *     beside a verified credential that makes the reader trust it. That is
 *     disintermediation — the learner who pays there loses escrow, refunds
 *     and every dispute route — and it is the same objection
 *     `src/lib/mentors/links.ts` raises against payment and messaging
 *     domains in profile links.
 *
 *     So this REFUSES rather than queues. Profile links can sit in
 *     `pending_review` because a link is inert until someone clicks it; a
 *     bio would be readable the moment it saved. Refusing also tells the
 *     partner immediately, while they are still in the form and can fix it.
 *
 *     The scanner's own description is returned, not a generic message:
 *     "remove a UPI handle" is actionable, "invalid bio" is not.
 */
export async function PUT(req: Request) {
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = mentorBioSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  const findings = scanForOffPlatformContact(parsed.data.bio);
  if (findings.length > 0) {
    return fail(
      "CONTACT_DETAILS_NOT_ALLOWED",
      `Please remove ${describeFindings(findings)}. Keeping arrangements on the platform is what protects your payment.`,
      422,
    );
  }

  try {
    const data = store();
    const patch: { bio: string; domain?: string } = { bio: parsed.data.bio };

    /**
     * ⚠️  RE-CHECKED SERVER-SIDE, NOT TRUSTED FROM THE FORM.
     *
     *     The select is built from this partner's own credentials, so an
     *     honest client can only send a proved track. That is not a control:
     *     a crafted request could name any domain, and a partner who could
     *     set their headline track to one they never proved would appear on
     *     a learner's screen as verified in it. `isVerifiedIn` reads
     *     `mentor_credentials`, which is the only thing that counts as
     *     evidence here.
     */
    if (parsed.data.primaryDomain) {
      const proved = await data.topics.isVerifiedIn(
        guard.identity.userId, parsed.data.primaryDomain,
      );
      if (!proved) {
        return fail(
          "NOT_VERIFIED_IN_DOMAIN",
          "You can only lead with a track you have already been verified in. Submit that track for verification first.",
          403,
        );
      }
      patch.domain = parsed.data.primaryDomain;
    }

    await data.identity.upsertMentorProfile(guard.identity.userId, patch);
    return ok({ bio: patch.bio, primaryDomain: patch.domain ?? null });
  } catch (e) {
    return failFromError(e);
  }
}
