import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarDays, MapPin, ReceiptText, ShieldCheck, Users } from "lucide-react";
import SessionTime from "@/components/common/SessionTime";
import SectionPanel from "@/components/layout/SectionPanel";
import Avatar from "@/components/media/Avatar";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import { store } from "@/lib/db";
import { rupees } from "@/lib/format/money";
import { avatarUrlsFor } from "@/lib/media/service";
import { STATUS_CHIP } from "../OfflineConsultingCard";
import OfflineConsultingActions from "./OfflineConsultingActions";
import InviteLearnerForm from "./InviteLearnerForm";

export const dynamic = "force-dynamic";
const LINES = [
  ["Professional fee", "professionalFeePaise"], ["Transport", "transportPaise"], ["Accommodation", "accommodationPaise"], ["Venue", "venuePaise"],
  ["Equipment rental", "equipmentRentalPaise"], ["Consumables", "consumablesPaise"], ["Maintenance", "maintenancePaise"], ["Contingency", "contingencyPaise"],
] as const;

/* A roster member's response, by meaning: accepted is confirmed (solid
   leaf), invited is an invitation still out, the marigold of a group
   forming; declined and removed are over. Always the word as well. */
const ATTENDEE_CHIP: Record<string, string> = {
  accepted: "chip-success",
  invited: "chip-forming",
  declined: "chip",
  removed: "chip",
};

export default async function OfflineConsultingDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity || !(await isEnabled("enableOfflineConsulting"))) notFound();
  const { id } = await params; const item = await store().offlineConsulting.get(id); if (!item) notFound();
  const attendees = await store().offlineConsulting.attendees(id);
  const viewerAttendee = attendees.find((row) => row.userId === identity.userId);
  const isRequester = item.requesterId === identity.userId;
  const canAccept = item.status === "open" && identity.activeRoles.includes("mentor") && item.requesterId !== identity.userId && (item.visibility === "verified_partners" || item.preferredPartnerId === identity.userId);
  const canDecline = canAccept;
  const canInvite = [item.requesterId, item.acceptedBy].includes(identity.userId) && ["open", "accepted"].includes(item.status);
  const runtimeTerms = await getRuntimeTerms();
  // The partner this engagement is with: the one who accepted, else the one
  // it was sent to. Their public profile is the same read the class page
  // makes; it carries the verified title (the seal) and is null for anyone
  // who is not an active verified partner, in which case no profile link.
  const partnerId = item.acceptedBy ?? item.preferredPartnerId;
  const partnerName = item.acceptedBy ? item.acceptedPartnerName : item.preferredPartnerName;
  const partnerProfile = partnerId ? await store().mentors.publicProfile(partnerId).catch(() => null) : null;
  // Faces for the roster and the partner. Cosmetic, so it fails open to the lettermark.
  const photos = await avatarUrlsFor([...new Set([...attendees.map((person) => person.userId), ...(partnerId ? [partnerId] : [])])]).catch(() => new Map<string, string>());

  return <div className="mx-auto max-w-4xl space-y-6 py-3">
    {/* One header card, as on the class and pool pages: what it is, its
        status as its own chip, the outcome, then the key facts. It was a
        dark gradient band with spaced capitals. */}
    <header className="card p-5 sm:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <p className="eyebrow">Offline consulting</p>
        <span className={`${STATUS_CHIP[item.status] ?? STATUS_CHIP.open} capitalize`}>{item.status}</span>
      </div>
      <h1 className="mt-2 text-3xl font-bold leading-tight">{item.title}</h1>
      <p className="mt-3 max-w-3xl leading-relaxed text-foreground">{item.outcome}</p>
      <dl className="mt-5 grid gap-4 border-t border-border pt-5 sm:grid-cols-3">
        <Fact icon={<MapPin className="h-5 w-5" />} label="Location">{item.cityLabel}{item.areaLabel ? `, ${item.areaLabel}` : ""}</Fact>
        <Fact icon={<CalendarDays className="h-5 w-5" />} label="When"><SessionTime utc={item.startsAt} canonicalTz={item.timezone} /></Fact>
        <Fact icon={<Users className="h-5 w-5" />} label="Group">Up to {item.capacity}</Fact>
      </dl>
      {partnerId && partnerName && (
        <PartnerBlock
          userId={partnerId}
          name={partnerName}
          label={item.acceptedBy ? `Your ${runtimeTerms.partnerLower}` : `Invited ${runtimeTerms.partnerLower}`}
          verifiedTitle={partnerProfile?.verifiedTitle ?? null}
          imageUrl={photos.get(partnerId) ?? null}
          linked={Boolean(partnerProfile)}
        />
      )}
    </header>

    <section className="grid items-start gap-5 lg:grid-cols-[1.2fr_.8fr]">
      {/* Money stays calm but coloured (9 Oct): the indigo `.money-held` box
          with its solid edge, figures through `.amount`, the total in ink. */}
      <div className="money-held p-5 sm:p-6">
        <div className="flex items-center gap-3"><span className="section-panel-icon bg-primary text-primary-foreground" aria-hidden><ReceiptText className="h-5 w-5" /></span><h2 className="text-xl font-bold">Agreed cost plan</h2></div>
        <p className="mt-2 text-sm text-foreground">Itemised before anyone accepts. Nothing is paid on this page.</p>
        <dl className="mt-5 divide-y divide-border rounded-xl border border-border bg-card px-4">
          {LINES.map(([label, key]) => <div key={key} className="flex items-center justify-between gap-3 py-2.5 text-sm"><dt className="text-muted-foreground">{label}</dt><dd className="amount">{rupees(item.costs[key])}</dd></div>)}
          <div className="flex items-center justify-between gap-3 py-4 text-lg"><dt className="font-bold">Quoted total</dt><dd className="amount text-2xl font-bold">{rupees(item.costs.totalPaise)}</dd></div>
        </dl>
        {item.costResponsibilityNote && <div className="mt-4 rounded-xl border border-border bg-card p-4"><p className="text-sm font-semibold text-foreground">Cost responsibility</p><p className="mt-1 text-sm leading-relaxed">{item.costResponsibilityNote}</p></div>}
        {item.logisticsNote && <div className="mt-3 rounded-xl border border-border bg-card p-4"><p className="text-sm font-semibold text-foreground">Logistics assumptions</p><p className="mt-1 text-sm leading-relaxed">{item.logisticsNote}</p></div>}
      </div>
      <div className="space-y-5"><OfflineConsultingActions requestId={item.id} canAccept={canAccept} canDecline={canDecline} canCancel={isRequester && ["open", "accepted", "declined"].includes(item.status)} invitedLearner={viewerAttendee?.attendeeRole === "learner" && viewerAttendee.status === "invited"} />{canInvite && <InviteLearnerForm requestId={item.id} />}</div>
    </section>

    <SectionPanel tone="brand" icon={Users} title="People in this engagement" description={`Only accepted parties and invited ${runtimeTerms.learnersLower} can see this list.`}>
      <ul className="divide-y divide-border rounded-xl border border-border bg-card px-4">
        {attendees.map((person) => (
          <li key={person.userId} className="flex items-center justify-between gap-3 py-3">
            <div className="flex min-w-0 items-center gap-3">
              {/* The seal only where a document review says so: the partner's
                  verified title, read above. Nobody else's is loaded. */}
              <Avatar
                name={person.displayName ?? "Platform member"}
                userId={person.userId}
                size="md"
                verified={person.userId === partnerId && Boolean(partnerProfile?.verifiedTitle)}
                verifiedTitle={person.userId === partnerId ? partnerProfile?.verifiedTitle ?? null : null}
                imageUrl={photos.get(person.userId) ?? null}
              />
              <div className="min-w-0">
                <p className="break-words font-bold">{person.displayName ?? "Platform member"}</p>
                {/* Runtime terminology, not the raw role key (9 Oct 2026). */}
                <p className="text-sm text-muted-foreground">
                  {{ requester: "Organiser", partner: runtimeTerms.partner, learner: runtimeTerms.learner }[person.attendeeRole] ?? person.attendeeRole}
                </p>
              </div>
            </div>
            <span className={`${ATTENDEE_CHIP[person.status] ?? "chip"} shrink-0 capitalize`}>{person.status}</span>
          </li>
        ))}
      </ul>
    </SectionPanel>
    <div className="notice-warning flex items-start gap-2 p-4">
      <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <p><strong>Safety:</strong> meet at a public, campus or verified organisation venue. Never exchange home addresses, private credentials or employer-confidential information.</p>
    </div>
  </div>;
}

/**
 * The person, as on the class page: a large face with the seal (drawn only
 * from a document review, `verifiedTitle`), the name and the credential in
 * full, and one link to the profile when a public one exists.
 */
function PartnerBlock({ userId, name, label, verifiedTitle, imageUrl, linked }: {
  userId: string; name: string; label: string; verifiedTitle: string | null; imageUrl: string | null; linked: boolean;
}) {
  const body = <>
    <Avatar name={name} userId={userId} size="lg" verified={Boolean(verifiedTitle)} verifiedTitle={verifiedTitle} imageUrl={imageUrl} />
    <span className="min-w-0">
      <span className="block text-xs text-muted-foreground">{label}</span>
      <span className="block break-words font-bold group-hover:text-primary group-hover:underline">{name}</span>
      {verifiedTitle && <span className="block text-sm text-muted-foreground">{verifiedTitle}</span>}
    </span>
  </>;
  return linked
    ? <Link href={`/mentors/${userId}`} className="group mt-5 flex items-center gap-3 rounded-xl border border-primary/25 bg-accent p-3 transition hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">{body}</Link>
    : <div className="mt-5 flex items-center gap-3 rounded-xl border border-primary/25 bg-accent p-3">{body}</div>;
}

function Fact({ icon, label, children }: { icon: React.ReactNode; label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2.5">
      <span className="mt-0.5 shrink-0 text-primary" aria-hidden>{icon}</span>
      <div className="min-w-0">
        <dt className="text-sm text-muted-foreground">{label}</dt>
        <dd className="mt-0.5 text-sm font-semibold text-foreground">{children}</dd>
      </div>
    </div>
  );
}
