import Link from "next/link";
import { redirect } from "next/navigation";
import { UserPlus } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import JoinReasons from "@/components/auth/JoinReasons";
import SectionPanel from "@/components/layout/SectionPanel";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { authReturnHref, campaignRequestReturnPath } from "@/lib/auth/campaignRequestReturn";
import { brand } from "@/config/brand";
import { terms } from "@/config/terminology";
import { firebaseClientConfig } from "@/lib/otp/firebaseClient";
import SignupForm from "./SignupForm";

export const metadata = { title: `Join ${brand.name}` };

/**
 * Never static: it reads a runtime flag and the current session, and a baked
 * page would show a signed-in person a sign-up form.
 */
export const dynamic = "force-dynamic";

export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  const passwordEnabled = await isEnabled("enableEmailPasswordLogin");
  const firebaseEnabled = await isEnabled("enableFirebasePhoneVerification");
  const firebaseConfigured = firebaseClientConfig() !== null;
  const requestedCampaignPath = campaignRequestReturnPath(next);
  const preserveCampaignRequest = requestedCampaignPath !== null
    && await isEnabled("enableCampaignRequestAuthReturn");
  const campaignReturnPath = preserveCampaignRequest ? requestedCampaignPath : null;

  /**
   * Somebody already signed in does not need to create an account — send them
   * to the step that actually remains, which is their profile.
   */
  if (await getIdentity()) redirect(campaignReturnPath ?? "/join/learner");

  /**
   * ⚠️  FAIL CLOSED WITH THE SAME FLAG AS SIGN-IN (rule 7).
   *
   *     Phone sign-up shares `enablePhoneOtpLogin` with phone sign-in on
   *     purpose. If sign-up worked while sign-in was switched off, this page
   *     would create accounts that nobody could then get back into.
   *
   *     Rendered as a real explanation rather than a 404: unlike a dormant
   *     vertical, the existence of sign-up is not a secret, and a stranger
   *     who cannot get in needs to be told what to do instead.
   */
  if (!(await isEnabled("enablePhoneOtpLogin"))) {
    return (
      <div className="mx-auto max-w-xl py-10">
        {/*
          ⚠️  DO NOT SAY "SWITCHED OFF". `copy:scan` FAILS ON IT, AND I WROTE
              THE VIOLATION THAT MADE IT FAIL.

              Naming a switch tells a stranger about our internal
              configuration and implies somebody chose to shut them out. What
              they need is the alternative that works, which is the next
              sentence.
        */}
        <PageHeader
          tone="brand"
          icon={UserPlus}
          title="Create your account from the sign-in page"
          description="Sign-up by mobile number is not open right now. Signing in with email or Google for the first time creates your account."
          actions={
            <Link href={authReturnHref("/login", campaignReturnPath)} className="btn-inverse">
              Continue with email or Google
            </Link>
          }
        />
      </div>
    );
  }

  /**
   * ⚠️  SAY BACK THE PATH THEY PICKED.
   *
   *     The home page offers two doors — learner and {partner} — and carries
   *     the choice here as `?next=`. A sign-up page that then says the same
   *     thing to both makes the choice look like it was ignored, and someone
   *     who picked the teaching path has no way to tell they are still on it
   *     until two screens later.
   *
   *     Read only to choose a sentence. The actual redirect is validated in
   *     `SignupForm` and again by `safeNext` on the server.
   */
  const teaching = campaignReturnPath === null && typeof next === "string" && next.startsWith("/join/mentor");

  /* 9 Oct colour pass: the same shape as /login and /login/phone — an indigo
     band beside the form on a desktop, above it on a phone, and the form's
     white card on a brand panel. The h1 text is unchanged. */
  return (
    <div className="mx-auto max-w-4xl py-6 sm:py-10">
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_26rem]">
        <PageHeader
          tone="brand"
          icon={UserPlus}
          eyebrow="Create an account"
          title={<>Join {brand.name}</>}
          // `lg:self-start`: the band ends where its content does, instead of
          // stretching to the form's height as an empty indigo block (9 Oct).
          className="mb-0 lg:self-start"
          description={
            campaignReturnPath
              ? "Two steps: who you are, then your number. Then we will take you back to your learning request."
              : teaching
              ? `Two steps: who you are, then your number. Your ${terms.partnerLower} verification comes next.`
              : "Two steps: who you are, then your number. Your learning profile comes next."
          }
        >
          <JoinReasons />
        </PageHeader>
        <div className="min-w-0">
          <SectionPanel tone="brand">
            <SignupForm
              campaignReturnPath={campaignReturnPath}
              passwordEnabled={passwordEnabled}
              firebaseEnabled={firebaseEnabled}
              firebaseConfigured={firebaseConfigured}
            />
          </SectionPanel>
        </div>
      </div>
    </div>
  );
}
