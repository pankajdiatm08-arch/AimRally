import Link from "next/link";
import { UserCheck } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import PartnerOnboardingConsole from "./PartnerOnboardingConsole";

export const dynamic = "force-dynamic";
export const metadata = { title: "How new tutors join" };

/**
 * 306. One place for the owner's decision of 27 Nov 2026: how a new
 * Learning Partner joins (documents / approval / instant), which tracks
 * need proof to teach, the one-tap approval queue, and recording what a
 * reviewer checked (shown on the partner's profile as a badge).
 */
export default async function PartnerOnboardingPage() {
  const guard = await requireScope("verification");
  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Admin access needed</h1>
        <p className="mt-2 text-sm text-muted-foreground">{guard.message}</p>
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }
  const data = store().partnerOnboarding;
  const [mode, pending, tracks] = await Promise.all([
    data.mode(), data.pendingApplications().catch(() => []), data.tracks().catch(() => []),
  ]);
  return (
    <div className="mx-auto max-w-3xl py-6">
      <PageHeader
        tone="calm"
        icon={UserCheck}
        eyebrow="Admin · verification"
        title="How new tutors join"
        description="Who can start teaching, which tracks need proof, and the badges learners see."
      />
      <PartnerOnboardingConsole initialMode={mode} pending={pending} tracks={tracks} />
    </div>
  );
}
