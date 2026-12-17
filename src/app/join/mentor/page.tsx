import { redirect } from "next/navigation";
import { getIdentity } from "@/lib/auth/guards";
import { terms } from "@/config/terminology";
import { store } from "@/lib/db";
import JoinMentorForm from "./JoinMentorForm";

export const metadata = { title: `Become a ${terms.partner}` };
export const dynamic = "force-dynamic";

/**
 * ⚠️  A SERVER GATE IN FRONT OF THE FORM, BECAUSE THERE WAS NONE.
 *
 *     This page was a client component with no auth check at all. An
 *     anonymous visitor could fill in every field — name, track,
 *     bio, service status, topics — press submit, and get
 *     "Sign in required." from /api/register/mentor. Their work was
 *     discarded and they were left on a dead form with no route forward.
 *
 *     This is the FIRST thing a new mentor does. The home page offers
 *     "Get started as a partner" and it led here.
 *
 *     `?next=` carries which path they chose, so signing in returns them
 *     to the mentor form rather than dumping them on the learner one — the
 *     choice they made on the home page survives the detour.
 */
export default async function JoinMentorPage() {
  const identity = await getIdentity();
  if (!identity) redirect("/login?next=/join/mentor");
  /*
   * A13, the teaching path: sign-up with "I want to teach" lands here, and
   * it had already asked for the name. Pre-filled, still editable; a failed
   * read costs the pre-fill, never the page.
   */
  const profile = await store().identity.getProfile(identity.userId).catch(() => null);
  // The verified number already belongs to the signed-in profile. Asking for
  // it again on this form neither verifies nor saves it, so send an
  // unverified person to the one existing verification workflow before they
  // invest time in an application we must refuse.
  if (profile && !profile.phoneVerified) redirect("/settings/phone?next=%2Fjoin%2Fmentor");
  return <JoinMentorForm initialName={profile?.fullName ?? ""} mode={await store().partnerOnboarding.mode()} />;
}
