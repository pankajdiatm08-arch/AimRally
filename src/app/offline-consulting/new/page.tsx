import { notFound } from "next/navigation";
import Link from "next/link";
import { MapPin } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import OfflineConsultingForm from "./OfflineConsultingForm";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";

export const metadata = { title: "Plan offline consulting" };
export const dynamic = "force-dynamic";

export default async function NewOfflineConsultingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const runtimeTerms = await getRuntimeTerms();
  // The flag FIRST (9 Oct 2026): with the feature off this page does not
  // exist for anyone, so nobody should be told which role it needs.
  if (!(await isEnabled("enableOfflineConsulting"))) notFound();
  const identity = await getIdentity();
  if (!identity) return <div className="card mx-auto max-w-xl p-6 text-content text-foreground">Sign in to create an invitation. <Link href="/login?next=/offline-consulting/new" className="font-bold text-primary underline">Sign in</Link></div>;
  if (!identity.activeRoles.includes("learner")) return (
    <div className="card mx-auto max-w-xl p-6 text-content text-foreground">
      <p>Offline consultations are planned by {runtimeTerms.learnersLower}.</p>
      <Link href="/join/learner" className="btn-primary mt-4 inline-flex">Add the {runtimeTerms.learnerLower} role</Link>
    </div>
  );
  const costPlannerEnabled = await isEnabled("enableOfflineCostPlanner");
  const sp = await searchParams;
  const raw = Array.isArray(sp.partner) ? sp.partner[0] : sp.partner;
  const preferredPartnerId = raw && /^[0-9a-f-]{36}$/i.test(raw) ? raw : null;
  return (
    <div className="mx-auto max-w-3xl py-3">
      <PageHeader
        tone="brand"
        icon={MapPin}
        eyebrow="In-person learning, without hidden costs"
        title="Plan an offline consultation"
        description={`Say what you want to learn, when, and roughly where, before a ${runtimeTerms.partnerLower} accepts.`}
      />
      {/* The form's white sections sit on one indigo panel. */}
      <SectionPanel tone="brand">
        <OfflineConsultingForm preferredPartnerId={preferredPartnerId} costPlannerEnabled={costPlannerEnabled} />
      </SectionPanel>
    </div>
  );
}
