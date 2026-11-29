import { notFound } from "next/navigation";
import Link from "next/link";
import { Handshake, MapPinned, ReceiptIndianRupee, ShieldCheck } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { listOfflineConsulting } from "@/lib/offlineConsulting/service";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import OfflineConsultingCard from "./OfflineConsultingCard";

export const metadata = { title: "Offline consulting" };
export const dynamic = "force-dynamic";

export default async function OfflineConsultingPage() {
  const runtimeTerms = await getRuntimeTerms();
  const identity = await getIdentity();
  if (!identity) return <div className="card mx-auto max-w-xl p-7 text-center"><h1 className="text-2xl font-bold">Sign in to plan an in-person consultation</h1><p className="mt-2 text-sm text-muted-foreground">Requests stay private to the invited people and verified {runtimeTerms.partnersLower} who may respond.</p><Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link></div>;
  if (!(await isEnabled("enableOfflineConsulting"))) notFound();
  const items = await listOfflineConsulting();
  const canCreate = identity.activeRoles.includes("learner");

  return (
    <div className="space-y-6 py-3">
      {/* The brand band (9 Oct). A flat indigo fill, never the old dark
          gradient with spaced capitals. */}
      <PageHeader
        tone="brand"
        icon={Handshake}
        eyebrow="Meet locally, agree clearly"
        title={<>Invite a verified {runtimeTerms.partnerLower} to your city.</>}
        description="Pick a date, a public venue type and what you want to learn. Every cost is shown, line by line, before anyone accepts."
        actions={canCreate ? <Link href="/offline-consulting/new" className="btn-inverse">Plan an in-person engagement</Link> : undefined}
      />

      <SectionPanel tone="brand" icon={ShieldCheck} title="How every request is protected">
        <section className="grid gap-4 sm:grid-cols-3" aria-label="Offline consulting safeguards">
          <Value icon={<ReceiptIndianRupee className="h-5 w-5" />} title="No bundled mystery fee">Every cost line is visible before acceptance.</Value>
          <Value icon={<MapPinned className="h-5 w-5" />} title="Broad location first">Only city, coarse area and public venue type appear before acceptance.</Value>
          <Value icon={<ShieldCheck className="h-5 w-5" />} title="Learning-only boundary">No home address, personal contact details or employer-confidential information.</Value>
        </section>
      </SectionPanel>

      <SectionPanel
        tone="brand"
        icon={Handshake}
        title="Offline consulting"
        description="Your invitations and engagements"
        actions={canCreate ? <Link href="/offline-consulting/new" className="btn-ghost bg-card">New invitation</Link> : undefined}
      >
        {items.length ? (
          <div className="grid gap-4 md:grid-cols-2">{items.map((item) => <OfflineConsultingCard key={item.id} item={item} />)}</div>
        ) : (
          /* The empty state: a solid icon chip, what it is for, one example
             and one next step. */
          <div className="card p-8 text-center">
            <span className="mx-auto grid h-12 w-12 place-items-center rounded-xl bg-primary text-primary-foreground" aria-hidden><Handshake className="h-6 w-6" /></span>
            <h3 className="mt-3 font-bold">No offline requests yet</h3>
            <p className="mx-auto mt-2 max-w-xl text-sm text-foreground">Meet a verified {runtimeTerms.partnerLower} in person, at a public venue in your city. For example, a weekend workshop at a campus hall for you and your study group.</p>
            <p className="mx-auto mt-2 max-w-xl text-sm text-muted-foreground">Start with the outcome and city. The exact venue is agreed only with the people who accept.</p>
            {canCreate && <Link href="/offline-consulting/new" className="btn-primary mt-5 inline-flex">Create the first request</Link>}
          </div>
        )}
      </SectionPanel>
    </div>
  );
}

/* A filled icon chip, as on the landing page's promises: the safeguard reads
   as an object with colour on it, not a grey caption. An h3: it sits under
   the panel's h2. */
function Value({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return <div className="card p-4"><div className="flex items-center gap-3"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground" aria-hidden>{icon}</span><h3 className="font-bold">{title}</h3></div><p className="mt-3 text-sm leading-relaxed text-foreground">{children}</p></div>;
}
