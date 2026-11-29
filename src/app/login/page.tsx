import { MOCK_DB } from "@/lib/db";
import { IDLE_REASON } from "@/lib/auth/idle";
import { safeNext } from "@/lib/auth/session";
import { isEnabled } from "@/lib/config/flags";
import {
  authReturnHref,
  campaignRequestAuthDestination,
  campaignRequestReturnPath,
} from "@/lib/auth/campaignRequestReturn";
import LoginForm from "./LoginForm";

// Flags are read below and toggle at runtime, so this route must never be
// statically rendered — a baked-in flag value would ignore the admin console.
export const dynamic = "force-dynamic";

export const metadata = { title: "Sign in" };

/**
 * Server component so it can read the DRIVER, which is a server-only
 * value. The mock sign-in panel used to test `NEXT_PUBLIC_MOCK_DB` on the
 * client — and once the driver moved to `DB_DRIVER`, that variable was
 * never set, so the panel silently disappeared and there was no way to
 * sign in offline at all.
 *
 * `?error=` is set by /auth/callback when an emailed link fails — expired,
 * already used, or malformed. Showing it here is the difference between
 * "that link has expired, request another" and an unexplained bounce back
 * to a login form that looks like it did nothing.
 */
export default async function Login({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string; reason?: string }>;
}) {
  const { error, next, reason } = await searchParams;

  /**
   * ⚠️  THE SHARED HELPER, NOT A SECOND COPY.
   *
   *     I first wrote this validation inline here — and `safeNext` already
   *     existed in lib/auth/session.ts, exported specifically so it could
   *     be unit tested ("a security control nobody can test is a security
   *     control nobody can trust"). Two copies of an open-redirect guard
   *     is one copy that eventually drifts and stops guarding.
   *
   *     /auth/callback validates it a second time independently, so a
   *     crafted `next` is refused whichever route it arrives through.
  */
  const target = safeNext(next ?? null);
  const campaignRequestPath = campaignRequestReturnPath(target);
  /**
   * ⚠️  PHONE READS ITS REAL FLAG EVEN IN MOCK MODE. THE OTHERS DO NOT, AND
   *     THE DIFFERENCE IS WHETHER THE OPTION LEADS ANYWHERE.
   *
   *     Mock mode used to force all four on, so the production sign-in
   *     screen stays visible offline — you cannot review or a11y-check a
   *     card that is hidden. That reasoning holds for email and social:
   *     they render INLINE, and pressing them simply does not complete.
   *
   *     Phone is different. It is a LINK to `/login/phone`, and that page —
   *     plus `POST /api/auth/phone-signin/send` — both enforce
   *     `enablePhoneOtpLogin`. Forcing the link on while the destination
   *     refuses produced a sign-in page that advertised a door and then
   *     answered "Sign in another way" behind it, with the API returning
   *     403 FEATURE_DISABLED.
   *
   *     Found by opening /login in a browser and following the link. The
   *     component this feeds carries the note "MUST NOT PROMISE WHAT THE
   *     PAGE DOES NOT OFFER" — this is that rule, applied to the one option
   *     that navigates.
   */
  const [phoneEnabled, preserveCampaignRequest] = await Promise.all([
    isEnabled("enablePhoneOtpLogin"),
    campaignRequestPath ? isEnabled("enableCampaignRequestAuthReturn") : Promise.resolve(false),
  ]);
  const campaignReturnPath = preserveCampaignRequest ? campaignRequestPath : null;
  const nextAfterSignIn = campaignRequestAuthDestination(target, preserveCampaignRequest);
  const [emailEnabled, googleEnabled, microsoftEnabled, passwordEnabled] = MOCK_DB
    ? [true, true, true, false]
    : await Promise.all([
        isEnabled("enableAnyEmailLogin"),
        isEnabled("enableGoogleLogin"),
        isEnabled("enableMicrosoftLogin"),
        isEnabled("enableEmailPasswordLogin"),
      ]);
  return (
    <LoginForm
      callbackError={error ?? null}
      // Compared against the constant the middleware uses, so the two cannot
      // drift into a notice that never shows.
      signedOutForIdle={reason === IDLE_REASON}
      next={nextAfterSignIn}
      signupHref={authReturnHref("/signup", campaignReturnPath)}
      phoneHref={authReturnHref("/login/phone", campaignReturnPath)}
      passwordEnabled={passwordEnabled}
      emailEnabled={emailEnabled}
      googleEnabled={googleEnabled}
      microsoftEnabled={microsoftEnabled}
      phoneEnabled={phoneEnabled}
    />
  );
}
