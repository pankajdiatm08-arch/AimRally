import { terms } from "@/config/terminology";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { AlertTriangle, BadgeCheck, Hourglass, ShieldCheck } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel, { type SectionTone } from "@/components/layout/SectionPanel";
import { requireAuth } from "@/lib/auth/guards";
import { getConfig } from "@/lib/config/flags";
import { store } from "@/lib/db";
import VerifyForm from "./VerifyForm";

// Flags are read below and toggle at runtime, so this route must never be
// statically rendered — a baked-in flag value would ignore the admin console.
export const dynamic = "force-dynamic";

export const metadata = { title: `${terms.partner} verification` };

/*
 * 9 Oct colour pass: each state is a panel coloured by what it means for you
 * — waiting is information (indigo), approved is earned (leaf), not approved
 * needs your action (orange). Whole tone names in a lookup, never built.
 */
const STATUS_COPY: Record<string, { title: string; tone: SectionTone; icon: LucideIcon; body: string }> = {
  pending: {
    title: "Under review",
    tone: "brand",
    icon: Hourglass,
    body: "A reviewer is checking your documents. You cannot publish classes until this clears.",
  },
  approved: {
    title: "Verified",
    tone: "success",
    icon: BadgeCheck,
    body: "Your title is fixed to exactly what you proved and cannot be edited.",
  },
  rejected: {
    title: "Not approved",
    tone: "urgent",
    icon: AlertTriangle,
    body: "You can submit again with corrected documents. Your learner account is unaffected.",
  },
};

export default async function MentorVerify() {
  const runtimeTerms = await getRuntimeTerms();
  const guard = await requireAuth();

  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Sign in required</h1>
        <p className="mt-2 text-sm text-muted-foreground">{guard.message}</p>
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }

  const data = store();
  const [profile, submission, mentor, config] = await Promise.all([
    data.identity.getProfile(guard.identity.userId),
    data.verification.latestForUser(guard.identity.userId),
    data.identity.getMentorProfile(guard.identity.userId),
    getConfig(),
  ]);

  const status = submission ? STATUS_COPY[submission.status] : null;
  // A pending mentor still resolves flags as a learner. This experiment is
  // therefore deliberately read from the current request rather than a
  // mentor-only audience; the applicant can still correct either value.
  const applicationContextPrefill =
    config.flags.enableMentorVerificationContextPrefill === true &&
    mentor !== null;

  // A result already under review remains readable. This gate is only for a
  // fresh or rejected application, where the next action would create a new
  // submission. The API repeats the guard before every write.
  const needsPhoneVerification = !profile?.phoneVerified &&
    (!submission || submission.status === "rejected");

  if (needsPhoneVerification) {
    return (
      <div className="mx-auto max-w-2xl py-4">
        <PageHeader
          tone="calm"
          icon={ShieldCheck}
          eyebrow={runtimeTerms.partner}
          title="Verify your phone first"
          description="A verified number is required before you submit mentor documents."
        />
        <SectionPanel
          tone="urgent"
          icon={AlertTriangle}
          title="One step before verification"
          description="Verify the number on your profile, then return here to submit your documents."
        >
          <Link href="/settings/phone" className="btn-primary inline-flex">Verify your phone</Link>
        </SectionPanel>
      </div>
    );
  }

  /* A calm band: this is a document review, not a sales page. */
  return (
    <div className="mx-auto max-w-2xl py-4">
      <PageHeader
        tone="calm"
        icon={ShieldCheck}
        eyebrow={runtimeTerms.partner}
        title="Get verified"
        description="We check your result once. If approved, your public title is fixed to exactly what you proved."
      />

      {submission && status && (
        <SectionPanel tone={status.tone} icon={status.icon} title={status.title} description={status.body} className="mb-6">
          <div className="card p-4">
            <dl className="space-y-1 text-sm">
              <div className="flex gap-2">
                <dt className="font-semibold">Claimed title:</dt>
                <dd>{submission.claimedTitle}</dd>
              </div>
              {mentor?.verifiedTitle && (
                <div className="flex gap-2">
                  <dt className="font-semibold">Verified title:</dt>
                  <dd className="font-bold">{mentor.verifiedTitle}</dd>
                </div>
              )}
              {submission.reviewerNote && (
                <div className="flex gap-2">
                  <dt className="font-semibold">Reviewer note:</dt>
                  <dd>{submission.reviewerNote}</dd>
                </div>
              )}
            </dl>
          </div>
          {/* Approved: the next step belongs with the verdict, not in a
              second box under it. */}
          {submission.status === "approved" && (
            <div className="mt-4 text-sm">
              <p className="font-bold">Nothing left to do here.</p>
              <p className="mt-1 text-foreground">
                To change your title you would need a new credential and a new review.
              </p>
              <Link href="/mentor" className="btn-primary mt-4 inline-flex">Go to dashboard</Link>
            </div>
          )}
        </SectionPanel>
      )}

      {submission?.status === "approved" ? null : submission?.status === "pending" ? null : (
        <VerifyForm
          verticals={config.verticals.map((v) => ({ key: v.key, label: v.label }))}
          initialVerticalKey={applicationContextPrefill ? mentor?.domain : undefined}
          initialServiceStatus={applicationContextPrefill ? mentor?.serviceStatus : undefined}
          applicationContextPrefilled={applicationContextPrefill}
          mode={await store().partnerOnboarding.mode()}
        />
      )}
    </div>
  );
}
