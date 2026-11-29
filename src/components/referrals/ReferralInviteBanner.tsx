/**
 * "<First name> invited you to <brand>." for a visitor who arrived through a
 * referral link (`/r/<CODE>`). Server component: the code lives in an
 * httpOnly cookie, so only the server can read it.
 *
 * Renders NOTHING unless all of these hold, checked in this order so the
 * database is only asked when the answer could matter:
 *
 *   · the `mentorpool_referral` cookie is present and has the route's shape;
 *   · `enableReferralDeepLinks` AND `enableReferralInviterName` (254, ships
 *     OFF) are both on for this caller;
 *   · `referral_inviter_preview` returns a name.
 *
 * ⚠️  THE NAME IS A FIRST NAME AND NOTHING ELSE, decided in Postgres, not
 *     here. Migration 254 explains why showing it reveals that a code exists
 *     and why that is the owner's switch. This component must never be given
 *     a fuller name to "personalise" the line.
 *
 * Signed-in people never see it: the root layout mounts this for signed-out
 * visitors only, and the component re-checks identity itself.
 */
import Link from "next/link";
import { cookies } from "next/headers";
import { brand } from "@/config/brand";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

/** Set by `src/app/r/[code]/route.ts`, read again at learner registration. */
const REFERRAL_COOKIE = "mentorpool_referral";

/** The shape the redirect route accepts. Anything else never reaches the database. */
const COOKIE_SHAPE = /^[A-Z0-9]{4,16}$/;

export default async function ReferralInviteBanner({ className = "" }: { className?: string }) {
  const code = (await cookies()).get(REFERRAL_COOKIE)?.value;
  if (!code || !COOKIE_SHAPE.test(code)) return null;
  // ⚠️  SIGNED-OUT ONLY, CHECKED HERE TOO. The flag's audiences inherit (254)
  //     so /referrals can tell a signed-in SHARER they will be named; keeping
  //     the banner from signed-in people is therefore this check and the
  //     layout's, not the flag's.
  if (await getIdentity()) return null;

  if (!(await isEnabled("enableReferralDeepLinks"))) return null;
  if (!(await isEnabled("enableReferralInviterName"))) return null;

  const name = await store().discovery.referralInviterName(code);
  if (!name) return null;

  return (
    <div
      data-referral-invite=""
      className={`rounded-xl border border-forming-deep/40 bg-forming-tint px-4 py-3 text-sm text-foreground ${className}`}
    >
      <p>
        <span className="font-semibold">{name}</span> invited you to {brand.name}.{" "}
        <Link
          href="/login"
          className="rounded-sm font-semibold text-primary underline-offset-4 hover:underline focus-visible:underline"
        >
          Sign in or join
        </Link>
      </p>
    </div>
  );
}
