import Link from "next/link";
import { notFound } from "next/navigation";
import { Compass } from "lucide-react";
import BackLink from "@/components/common/BackLink";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { partnerTakesAdvisory, advisoryUnavailableReason } from "@/lib/advisory/applicability";
import { requireRole } from "@/lib/auth/guards";
import { getConfig, isEnabled } from "@/lib/config/flags";
import { verticalLabel } from "@/lib/config/verticalLabel";
import { publicProfile } from "@/lib/mentors/service";
import { avatarUrlsFor } from "@/lib/media/service";
import { terms } from "@/config/terminology";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import AdvisoryRequestForm from "./AdvisoryRequestForm";

// Flags are read below and toggle at runtime, so this route must never be
// statically rendered — a baked-in flag value would ignore the admin console.
export const dynamic = "force-dynamic";

export const metadata = { title: `Ask an ${terms.advisor}` };

export default async function NewAdvisoryPage({ searchParams }: { searchParams: Promise<{ partner?: string; duration?: string }> }) {
  const runtimeTerms = await getRuntimeTerms();
  const enabled = await isEnabled("enableCareerAdvisory");
  // "Not available for your current rollout" told a learner they had been
  // sorted into a cohort they cannot see or influence.
  if (!enabled) notFound();

  const guard = await requireRole(["learner"]);
  if (!guard.ok) return (
    <div className="card mx-auto max-w-2xl p-6">
      <h1 className="text-2xl font-bold">{runtimeTerms.learner} access needed</h1>
      <p className="mt-2 text-sm text-muted-foreground">Sign in and activate your learner profile before sending an advisory request.</p>
      <Link href={guard.status === 401 ? "/login" : "/join/learner"} className="btn-primary mt-4 inline-flex">Continue</Link>
    </div>
  );

  const query = await searchParams;
  const requestedPartner = query.partner && query.partner !== guard.identity.userId
    ? await publicProfile(query.partner).catch(() => null)
    : null;
  const durationHint = [30, 45, 60, 90].includes(Number(query.duration)) ? Number(query.duration) : 45;

  /**
   * A partner reached by link who does not take these requests.
   *
   * The database refuses this now, but discovering that AFTER writing out a
   * goal, a context summary and a budget is a waste of somebody's evening.
   * Said before the form, with the useful alternative attached — their
   * classes — rather than as a validation error after the fact.
   */
  const config = await getConfig();
  const partnerMismatch = requestedPartner !== null && !partnerTakesAdvisory(
    [requestedPartner.domain, ...requestedPartner.credentials.map((c) => c.domain)],
    config.verticals
  );

  if (partnerMismatch && requestedPartner) {
    const fieldLabel = requestedPartner.domain
      ? verticalLabel(config.verticals, requestedPartner.domain)
      : null;
    return (
      <div className="mx-auto max-w-2xl py-4">
        <PageHeader
          back={<BackLink href={`/mentors/${requestedPartner.userId}`} label="Back to the profile" />}
          tone="brand"
          icon={Compass}
          title={<>{requestedPartner.fullName ?? runtimeTerms.partner} does not take these requests</>}
          description={<>{advisoryUnavailableReason(fieldLabel)} This is for career readiness, onboarding, portfolios and mock interviews.</>}
          actions={
            <>
              <Link href={`/mentors/${requestedPartner.userId}`} className="btn-inverse">
                See their classes
              </Link>
              <Link href="/advisory/new" className="btn-inverse-ghost">
                Ask a different {runtimeTerms.advisorLower}
              </Link>
            </>
          }
        />
      </div>
    );
  }

  // The face beside "Only <name>", photograph only when approved and the
  // flag is on. Optional: a failed read leaves the lettermark, never a 500.
  const photos = requestedPartner
    ? await avatarUrlsFor([requestedPartner.userId]).catch(() => new Map<string, string>())
    : new Map<string, string>();

  return (
    <div className="mx-auto max-w-3xl py-4">
      <PageHeader
        tone="brand"
        icon={Compass}
        eyebrow="Private guidance"
        title={<>Ask an {runtimeTerms.advisor}</>}
        description="Prepare for a new role, practise an interview or review work you own."
      />
      {/* The form's white sections sit on one indigo panel, never straight on
          the grey canvas. The confidentiality agreement stays in the form. */}
      <SectionPanel tone="brand">
        <AdvisoryRequestForm
          preferredPartnerId={requestedPartner?.userId ?? null}
          preferredPartnerName={requestedPartner?.fullName ?? null}
          preferredPartnerVerifiedTitle={requestedPartner?.verifiedTitle ?? null}
          preferredPartnerImageUrl={requestedPartner ? photos.get(requestedPartner.userId) ?? null : null}
          preferredDurationMinutes={durationHint}
        />
      </SectionPanel>
    </div>
  );
}
