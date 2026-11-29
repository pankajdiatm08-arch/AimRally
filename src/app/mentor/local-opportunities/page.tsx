import Link from "next/link";
import { notFound } from "next/navigation";
import { MapPin } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import { requireRole } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import { canTeachAsPartner } from "@/lib/mentors/canTeach";
import LocalDemandClient from "./LocalDemandClient";

export const metadata = { title: "Local demand radar" };
export const dynamic = "force-dynamic";

export default async function LocalOpportunitiesPage() {
  const runtimeTerms = await getRuntimeTerms();
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) return <div className="card mx-auto max-w-xl p-6"><h1 className="text-xl font-bold">{runtimeTerms.partner} access required</h1><p className="mt-2 text-sm text-muted-foreground">{guard.message}</p><Link href="/login" className="btn-primary mt-4 inline-flex">Sign in</Link></div>;
  // Absent, not withheld. This used to name the flag console and "selected
  // user IDs" — telling a mentor both that the capability exists and how we
  // decide who gets it. Nothing in the nav links here when it is off, so a
  // 404 is the honest answer to a typed URL or a stale bookmark.
  if (!(await isEnabled("enableNearbyPartnerDiscovery"))) notFound();

  const data = store();
  const mentor = await data.identity.getMentorProfile(guard.identity.userId);
  if (!(await canTeachAsPartner(mentor))) return <div className="card mx-auto max-w-xl p-6"><h1 className="text-xl font-bold">Verification required</h1><p className="mt-2 text-sm text-muted-foreground">Only verified {runtimeTerms.partnersLower} can see local demand.</p><Link href="/mentor/verify" className="btn-primary mt-4 inline-flex">Get verified</Link></div>;

  const [preference, radar] = await Promise.all([
    data.partnerLocalDiscovery.currentPreference().catch(() => null),
    data.partnerLocalDiscovery.radar(24).catch(() => []),
  ]);

  // 9 Oct: the marigold band — demand gathering near the partner.
  return (
    <div className="py-3">
      <PageHeader
        tone="forming"
        icon={MapPin}
        eyebrow="Optional local discovery"
        title="See learning demand near a broad city—never a person on a map"
        description={<>Choose topics, languages and ways to teach, and see groups of interest near you. {runtimeTerms.learner} names, exact counts, addresses and locations never appear.</>}
      />
      <LocalDemandClient initialPreference={preference} initialRadar={radar} />
    </div>
  );
}
