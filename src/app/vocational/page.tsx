import Link from "next/link";
import { notFound } from "next/navigation";
import { getConfig } from "@/lib/config/flags";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import { CircleCheck, HardHat, Sun, TriangleAlert, Truck, Wrench } from "lucide-react";
import DomainArtwork, { domainStyle, inferDomainFamily } from "@/components/discovery/DomainArtwork";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";

// Flags are read below and toggle at runtime, so this route must never be
// statically rendered — a baked-in flag value would ignore the admin console.
export const dynamic = "force-dynamic";

export const metadata = { title: "Practical and vocational learning" };

const DETAILS: Record<string, { icon: React.ReactNode; summary: string; outcomes: string[] }> = {
  solar_technician: {
    icon: <Sun className="h-6 w-6" aria-hidden />,
    summary: "Safety-first preparation for solar installation, inspection, basic troubleshooting and customer handover.",
    outcomes: ["Tools and electrical safety", "Installation sequence", "Basic O&M and fault reporting"],
  },
  industrial_fitter: {
    icon: <Wrench className="h-6 w-6" aria-hidden />,
    summary: "Structured practice in measurement, fit-up planning, drawings, hand tools and workplace safety.",
    outcomes: ["Measurement and tolerances", "Tool selection", "Safe fit-up workflow"],
  },
  field_service: {
    icon: <HardHat className="h-6 w-6" aria-hidden />,
    summary: "Prepare for customer-site work: diagnosis, service documentation, escalation and professional communication.",
    outcomes: ["Fault triage", "Service reports", "Customer and site communication"],
  },
  gig_worker_readiness: {
    icon: <Truck className="h-6 w-6" aria-hidden />,
    summary: "Practical platform literacy, customer communication, personal safety, record keeping and financial basics.",
    outcomes: ["Platform and route habits", "Customer communication", "Safety and earnings records"],
  },
};

export default async function VocationalPage() {
  const runtimeTerms = await getRuntimeTerms();
  const config = await getConfig();
  if (config.flags.enableVocationalLearning !== true) notFound();
  const tracks = config.verticals.filter((vertical) => vertical.category === "vocational");
  return (
    <div className="space-y-8 py-4">
      {/* 9 Oct (later): the flat indigo PageHeader band — never the pastel
          gradient that was removed. Each track card still carries its own
          rule and wash, on an indigo panel. */}
      <PageHeader
        tone="brand"
        icon={HardHat}
        eyebrow="Practical job readiness"
        title="Learn the workflow, safety habits and communication around real field roles."
        className="mb-0"
        description={<>Learn in small live groups from an eligible {runtimeTerms.partnerLower}, with checklists, demonstrations and role play. Completion records are learning evidence, not a government licence or trade certificate unless an accredited institution explicitly provides one.</>}
        actions={<><Link href="/campaigns/new" className="btn-inverse">Request a practical-skills class</Link><Link href="/discover" className="btn-inverse-ghost">Browse forming classes</Link></>}
      />
      <SectionPanel tone="brand" icon={Wrench} title="Available tracks">
        <div className="grid gap-4 sm:grid-cols-2">
          {tracks.map((track) => {
            const detail = DETAILS[track.key] ?? { icon: <HardHat className="h-6 w-6" />, summary: "Practical, outcome-led learning.", outcomes: [] };
            const family = inferDomainFamily({ key: track.key, label: track.label, category: track.category });
            return (
              <article key={track.key} data-domain={family} style={domainStyle(family, track.key)} className="card-domain flex flex-col overflow-hidden p-0">
                <DomainArtwork verticalKey={track.key} verticalLabel={track.label} category={track.category} rule />
                <div className="flex flex-1 flex-col p-6">
                  <span className="grid h-12 w-12 place-items-center rounded-xl bg-primary text-primary-foreground" aria-hidden>{detail.icon}</span>
                  <h3 className="mt-3 text-xl font-bold">{track.label}</h3>
                  <p className="mt-2 text-content text-muted-foreground">{detail.summary}</p>
                  <ul className="mt-4 space-y-2 text-sm text-foreground">{detail.outcomes.map((outcome) => <li key={outcome} className="flex gap-2"><CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden /><span>{outcome}</span></li>)}</ul>
                  <Link href={`/search?vertical=${encodeURIComponent(track.key)}`} className="btn-ghost mt-5 inline-flex self-start text-sm">Find this track</Link>
                </div>
              </article>
            );
          })}
          {tracks.length === 0 && <div className="card p-6 text-content text-foreground">No practical tracks are open right now. Check back soon.</div>}
        </div>
      </SectionPanel>
      <SectionPanel tone="urgent" icon={TriangleAlert} title="Safety and credential boundary">
        <p className="text-content text-foreground">Hands-on electrical, mechanical or site work needs proper supervision, PPE, equipment procedures and local rules. The platform must not promise employment, earnings, a government qualification or independent-work readiness from one online class.</p>
      </SectionPanel>
    </div>
  );
}
