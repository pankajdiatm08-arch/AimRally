import Link from "next/link";
import { notFound } from "next/navigation";
import { ClipboardList, ShieldAlert, Target } from "lucide-react";
import SessionTime from "@/components/common/SessionTime";
import SectionPanel from "@/components/layout/SectionPanel";
import Avatar from "@/components/media/Avatar";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import { store } from "@/lib/db";
import { avatarUrlsFor } from "@/lib/media/service";
import { ADVISORY_STATUS_CHIP } from "../AdvisoryCard";
import AdvisoryActions from "./AdvisoryActions";

// Flags are read below and toggle at runtime, so this route must never be
// statically rendered — a baked-in flag value would ignore the admin console.
export const dynamic = "force-dynamic";

const KIND_LABEL = {
  career_advisory: "Career advisory",
  portfolio_review: "Portfolio / résumé review",
  mock_interview: "Mock interview",
  onboarding_readiness: "Onboarding readiness",
} as const;

export default async function AdvisoryDetail({ params }: { params: Promise<{ id: string }> }) {
  if (!(await isEnabled("enableCareerAdvisory"))) notFound();
  const identity = await getIdentity();
  if (!identity) return <div className="card p-6"><h1 className="text-2xl font-bold">Sign in required</h1><Link href="/login" className="btn-primary mt-4 inline-flex">Sign in</Link></div>;
  const { id } = await params;
  const request = await store().advisory.get(id);
  if (!request) notFound();
  const isLearner = request.learnerId === identity.userId;
  const isEligiblePartner = request.status === "open" && request.learnerId !== identity.userId && (
    request.visibility === "verified_partners" || request.preferredPartnerId === identity.userId
  );

  // The partner shown is the one whose NAME is shown (accepted, else
  // preferred), so the face and the name can never belong to two people.
  const partnerName = request.acceptedPartnerName ?? request.preferredPartnerName ?? null;
  const partnerId = request.acceptedPartnerName ? request.acceptedBy : request.preferredPartnerName ? request.preferredPartnerId : null;
  // The same public read the class page makes: it carries the verified title
  // (the seal) and is null for anyone who is not an active verified partner.
  // Optional on this page, so it fails open to "no seal, no profile link".
  const partnerProfile = partnerId ? await store().mentors.publicProfile(partnerId).catch(() => null) : null;
  const partnerTitle = partnerProfile?.verifiedTitle ?? null;
  const photos = await avatarUrlsFor([request.learnerId, ...(partnerId ? [partnerId] : [])]).catch(() => new Map<string, string>());
  const terms = await getRuntimeTerms();
  const learnerName = request.learnerName ?? terms.learner;

  return (
    <div className="mx-auto max-w-3xl space-y-6 py-4">
      {/* One header card, as on the class page: what it is, its status as a
          coloured chip with the word, the title, then the two people. */}
      <header className="card p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-2">
          <p className="eyebrow">{KIND_LABEL[request.kind]}</p>
          <span className={`${ADVISORY_STATUS_CHIP[request.status] ?? "chip"} capitalize`}>
            <span className="sr-only">Status: </span>{request.status.replaceAll("_", " ")}
          </span>
        </div>
        <h1 className="mt-2 text-3xl font-bold leading-tight">{request.title}</h1>

        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <div className="flex items-center gap-3 rounded-xl border border-border bg-card p-3">
            <Avatar name={learnerName} userId={request.learnerId} size="md" imageUrl={photos.get(request.learnerId) ?? null} />
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">{terms.learner}</p>
              <p className="break-words font-bold">{learnerName}</p>
            </div>
          </div>
          {partnerId && partnerName ? (
            <div className="flex items-center gap-3 rounded-xl border border-primary/25 bg-accent p-3">
              {/* The seal only from a document review (`verifiedTitle`). */}
              <Avatar
                name={partnerName}
                userId={partnerId}
                size="lg"
                verified={Boolean(partnerTitle)}
                verifiedTitle={partnerTitle}
                imageUrl={photos.get(partnerId) ?? null}
              />
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">{terms.partner}</p>
                <p className="break-words font-bold">
                  {partnerProfile ? (
                    <Link href={`/mentors/${partnerId}`} className="rounded hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">{partnerName}</Link>
                  ) : partnerName}
                </p>
                {partnerTitle && <p className="text-sm text-muted-foreground">{partnerTitle}</p>}
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-primary/40 bg-accent p-3">
              <p className="text-xs text-muted-foreground">{terms.partner}</p>
              <p className="font-bold">{partnerName ?? `Open to ${terms.partnersLower}`}</p>
            </div>
          )}
        </div>
      </header>

      {/* The entity header above stays a card; the sections below carry the
          colour (9 Oct): white cards on tinted panels, each with its icon. */}
      <SectionPanel tone="brand" icon={Target} title="Desired outcome">
      <div className="card p-6">
        <p className="whitespace-pre-wrap text-sm leading-relaxed">{request.goal}</p>
        {request.contextSummary && <><h3 className="mt-5 font-bold">General context</h3><p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed">{request.contextSummary}</p></>}
        <dl className="mt-6 grid gap-3 border-t border-border pt-5 text-sm sm:grid-cols-2">
          <div><dt className="text-muted-foreground">Format</dt><dd className="flex flex-wrap gap-x-3 font-bold"><span className="capitalize">{request.mode.replaceAll("_", " ")}</span><span>{request.durationMinutes} min</span></dd></div>
          <div><dt className="text-muted-foreground">Budget ceiling</dt><dd className="font-bold tabular-nums">{request.budgetMaxPaise > 0 ? `₹${(request.budgetMaxPaise / 100).toLocaleString("en-IN")}` : "Free only"}</dd></div>
          {request.joiningDate && <div><dt className="text-muted-foreground">Joining / transition date</dt><dd className="font-bold">{new Date(`${request.joiningDate}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}</dd></div>}
          {/* An instant, so through <SessionTime> in the request's own zone
              (it was a bare toLocaleString in whatever zone the server ran). */}
          {request.desiredStartAt && <div><dt className="text-muted-foreground">Preferred time</dt><dd><SessionTime utc={request.desiredStartAt} canonicalTz={request.timezone} /></dd></div>}
        </dl>
      </div>
      </SectionPanel>
      <aside className="notice-warning flex items-start gap-3 p-4">
        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
        <p><strong>Confidentiality boundary:</strong> keep to transferable skills, public information and the {terms.learnerLower}&rsquo;s own experience. Never ask for or share employer or client secrets, internal source code, credentials, customer data or undisclosed interview content.</p>
      </aside>
      {request.partnerNote && (
        <SectionPanel tone="success" icon={ClipboardList} title={`${terms.partner} plan`}>
          <p className="card p-5 text-sm">{request.partnerNote}</p>
        </SectionPanel>
      )}
      {request.sessionId && <Link href={`/sessions/${request.sessionId}`} className="btn-primary inline-flex">Open scheduled session</Link>}
      <AdvisoryActions requestId={request.id} canAccept={isEligiblePartner} canDecline={isEligiblePartner && request.preferredPartnerId === identity.userId} canCancel={isLearner && ["open", "declined"].includes(request.status)} budgetMaxPaise={request.budgetMaxPaise} desiredStartAt={request.desiredStartAt} />
    </div>
  );
}
