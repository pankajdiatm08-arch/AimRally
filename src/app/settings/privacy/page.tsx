import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import Link from "next/link";
import { Database, ShieldCheck } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import DeleteAccount from "./DeleteAccount";
import { PrivacyNotice } from "@/components/privacy/PrivacyNotice";

export const metadata = { title: "Privacy and your data" };
export const dynamic = "force-dynamic";

/**
 * F47 / G3 — the DPDP screen.
 *
 * Says what is held, why, and how to get rid of it. Written to be read by
 * a person rather than to satisfy a checklist: "we keep invoices for eight
 * years because tax law says so" is a sentence somebody can act on;
 * "retention periods apply per applicable statute" is not.
 */
export default async function PrivacyPage() {
  const runtimeTerms = await getRuntimeTerms();
  const identity = await getIdentity();

  if (!identity) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Sign in required</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          This page is about your own data, so we need to know who you are.
        </p>
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }

  const data = store();
  const { blockers, earliestCompletion } = await data.learners.deletionBlockers(identity.userId);

  return (
    <div className="mx-auto max-w-2xl py-6">
      {/* 9 Oct colour pass: calm settings band; what we hold on a brand
          panel; deletion on its own urgent panel (inside DeleteAccount). */}
      <PageHeader
        tone="calm"
        icon={ShieldCheck}
        eyebrow="Settings"
        title="Privacy and your data"
        description="What we keep, why, and how to delete it."
      />

      {/*
        Shared with the PUBLIC notice at `/privacy` rather than duplicated.
        Two copies of a privacy statement is how one of them goes stale, and
        the stale one is always the public one.
      */}
      <SectionPanel tone="brand" icon={Database} title="Your data">
        <PrivacyNotice partnerLower={runtimeTerms.partnerLower} />
      </SectionPanel>

      <div className="mt-5">
        <DeleteAccount blockers={blockers} earliestCompletion={earliestCompletion} />
      </div>

      <p className="mt-6 text-sm text-muted-foreground">
        Also see{" "}
        <Link href="/settings/notifications" className="font-semibold text-primary underline">
          what we are allowed to send you
        </Link>
        .
      </p>
    </div>
  );
}
