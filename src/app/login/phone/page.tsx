import Link from "next/link";
import { Smartphone } from "lucide-react";
import BackLink from "@/components/common/BackLink";
import PageHeader from "@/components/layout/PageHeader";
import JoinReasons from "@/components/auth/JoinReasons";
import SectionPanel from "@/components/layout/SectionPanel";
import PhoneSignInForm from "./PhoneSignInForm";
import { isEnabled } from "@/lib/config/flags";
import { safeNext } from "@/lib/auth/session";
import {
  authReturnHref,
  campaignRequestAuthDestination,
  campaignRequestReturnPath,
} from "@/lib/auth/campaignRequestReturn";

export const metadata = { title: "Sign in with your phone" };
export const dynamic = "force-dynamic";

/**
 * Sign in — or sign up — with a phone number and nothing else.
 *
 * ⚠️  THIS WAS THE GAP. Every existing phone mechanism needed a session
 *     first: verifying a number (013) requires being signed in already, and
 *     account recovery (025) requires the number to already belong to a
 *     verified account. Nobody with no account and no email had a way in at
 *     all — the ordinary path for a large share of the market this product
 *     is built for (CLAUDE.md: India-first).
 *
 * 9 Oct colour pass: the same shape as /login — an indigo band beside the
 * form on a desktop, above it on a phone, and the form on a brand panel.
 */
export default async function PhoneSignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  const target = safeNext(next ?? null);
  const campaignRequestPath = campaignRequestReturnPath(target);
  const [enabled, preserveCampaignRequest] = await Promise.all([
    isEnabled("enablePhoneOtpLogin"),
    campaignRequestPath ? isEnabled("enableCampaignRequestAuthReturn") : Promise.resolve(false),
  ]);
  const campaignReturnPath = preserveCampaignRequest ? campaignRequestPath : null;
  const nextAfterSignIn = campaignRequestAuthDestination(target, preserveCampaignRequest);
  const loginHref = authReturnHref("/login", campaignReturnPath);
  const signupHref = authReturnHref("/signup", campaignReturnPath);
  if (!enabled) {
    return (
      <div className="mx-auto max-w-xl py-10">
        {/* ⚠️  NOT A 404 — somebody is trying to get INTO their account, and
            a dead end there is the worst place for one. It just stops naming
            the release console, audiences and user IDs, which was our
            internal machinery printed on a sign-in screen. */}
        <PageHeader
          tone="brand"
          icon={Smartphone}
          eyebrow="Sign in"
          title="Sign in another way"
          description="Phone sign-in is not available. Use your email address or a linked account instead."
          actions={<Link href={loginHref} className="btn-inverse">Back to sign in</Link>}
        />
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-4xl py-6 sm:py-10">
      {/* Above the grid rather than in PageHeader's `back`: that renders a
          sibling of the band, which would become its own grid cell. */}
      <div className="mb-3">
        <BackLink href={loginHref} label="Back to sign in" />
      </div>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_26rem]">
        {/* 9 Oct: this said "If not, one is created", which stopped being true
            when phone OTP became sign-in only (CLAUDE.md, locked). An unknown
            number is now refused and pointed at /signup by the form below. */}
        <PageHeader
          tone="brand"
          icon={Smartphone}
          eyebrow="Sign in"
          title="Continue with your phone"
          className="mb-0 lg:self-start"
          description="No password needed. We text a code to the number on your account."
        >
          <JoinReasons />
        </PageHeader>

        <div className="min-w-0">
          <SectionPanel tone="brand">
            <PhoneSignInForm next={nextAfterSignIn} signupHref={signupHref} />
          </SectionPanel>

          <p className="mt-5 text-sm">
            <Link href={loginHref} className="font-semibold text-primary underline">Use email or Google instead</Link>
          </p>
        </div>
      </div>
    </div>
  );
}
