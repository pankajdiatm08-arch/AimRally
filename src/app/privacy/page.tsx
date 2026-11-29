import Link from "next/link";
import { Database, ShieldCheck, SlidersHorizontal } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import { getIdentity } from "@/lib/auth/guards";
import { PrivacyNotice } from "@/components/privacy/PrivacyNotice";

export const metadata = { title: "Privacy" };
export const dynamic = "force-dynamic";

/**
 * THE PUBLIC PRIVACY NOTICE — readable BEFORE you have an account.
 *
 * ⚠️  THE FOOTER PROMISED THIS AND POINTED AT A SIGN-IN WALL.
 *
 *     "Privacy and data rights" linked to `/settings/privacy`, which starts
 *     with `getIdentity()`. A signed-out visitor deciding whether to hand
 *     over a phone number was asked to create the account first and read
 *     the policy afterwards.
 *
 *     `/settings/privacy` is still the right home for the CONTROLS —
 *     deletion, and the blockers on it — because those are about one
 *     person's own data. What is held and why is not personal to anybody,
 *     and belongs out here.
 */
export default async function PublicPrivacyPage() {
  const runtimeTerms = await getRuntimeTerms();
  const identity = await getIdentity();

  return (
    <div className="mx-auto max-w-2xl py-6">
      {/* 9 Oct colour pass: a LEAF band — privacy is a protection, the same
          family as the trust centre — and the notice on a brand panel. Still
          no track decoration: this is a do-not-decorate surface. */}
      <PageHeader
        tone="success"
        icon={ShieldCheck}
        eyebrow="Privacy"
        title="What we hold, and what we never hold"
        description="We keep what a class needs, and nothing that would be dangerous to lose."
      />

      <SectionPanel tone="brand" icon={Database} title="Your data">
        <PrivacyNotice partnerLower={runtimeTerms.partnerLower} />
      </SectionPanel>

      <SectionPanel
        tone="success"
        icon={SlidersHorizontal}
        title="Your controls"
        description="Delete your account at any time, and see anything in the way before you start."
      >
        {identity ? (
          <Link href="/settings/privacy" className="btn-primary inline-flex">
            Manage your data
          </Link>
        ) : (
          /*
            The CONTROLS need an identity — we cannot delete "your" account
            without knowing whose. That is a different thing from making the
            policy itself require one, which is what this page fixes.
          */
          <p className="text-sm text-foreground">
            They live in your settings once you have an account, because they
            act on your data.{" "}
            <Link href="/login" className="font-semibold text-primary underline underline-offset-2">Sign in</Link>.
          </p>
        )}
      </SectionPanel>

      <p className="mt-6 text-sm text-muted-foreground">
        Questions about any of this?{" "}
        <Link href="/support" className="font-semibold text-primary underline underline-offset-2">Contact support</Link>.
      </p>
    </div>
  );
}
