import Link from "next/link";
import { notFound } from "next/navigation";
import { ClipboardList, FlaskConical } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import { rupees } from "@/lib/format/money";
import JoinStudyButton from "./JoinStudyButton";

export const dynamic = "force-dynamic";
export const metadata = { title: "Research studies" };

/** `focus_group` -> "Focus group": a stored value, shown in sentence case. */
function modeLabel(mode: string): string {
  const words = mode.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export default async function Page() {
  if (!(await isEnabled("enableResearchStudies"))) notFound();
  const studies = await store().v13.listResearch();
  return (
    <div className="mx-auto max-w-5xl py-6">
      <PageHeader
        tone="brand"
        icon={FlaskConical}
        eyebrow="Research participation"
        title="Consent-first surveys, interviews and focus groups"
        description="See who runs a study, what it pays and whether it records before you volunteer. Volunteering for a public study never shows researchers your profile."
        actions={<Link href="/research/new" className="btn-inverse">Create a study</Link>}
      />

      <SectionPanel tone="brand" icon={ClipboardList} title="Studies recruiting now">
      <div className="grid gap-4 md:grid-cols-2">
        {studies.map((s) => (
          <article key={s.id} className="card flex flex-col p-5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="chip-brand">{modeLabel(s.studyMode)}</span>
            </div>
            <h3 className="mt-3 text-xl font-bold leading-snug">{s.title}</h3>
            <p className="mt-1 text-sm font-semibold text-foreground">{s.institutionName}</p>
            <p className="mt-3 text-content text-muted-foreground">{s.purpose}</p>
            <dl className="mt-4 grid grid-cols-2 gap-3 rounded-xl border border-primary/20 bg-accent p-3 text-sm">
              <div>
                <dt className="text-xs text-muted-foreground">Duration</dt>
                <dd className="font-bold text-foreground">{s.durationMinutes} min</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Compensation</dt>
                <dd className="price text-foreground">{s.compensationPaise ? rupees(s.compensationPaise) : "Unpaid"}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Recording</dt>
                <dd className="font-bold text-foreground">{modeLabel(s.recordingPolicy)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Retention</dt>
                <dd className="font-bold text-foreground">{s.retentionDays} days</dd>
              </div>
            </dl>
            <details className="mt-4 rounded-xl border border-border p-3 text-sm">
              <summary className="cursor-pointer rounded font-bold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
                Eligibility and participant information
              </summary>
              <p className="mt-2 text-muted-foreground"><strong className="text-foreground">Eligibility:</strong> {s.eligibilityText}</p>
              <p className="mt-2 text-muted-foreground">{s.participantInformation}</p>
            </details>
            <JoinStudyButton id={s.id} recordingPolicy={s.recordingPolicy} />
          </article>
        ))}
      </div>

      {studies.length === 0 && (
        <div className="card flex flex-col gap-4 p-6 sm:flex-row sm:items-start">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground" aria-hidden>
            <FlaskConical className="h-6 w-6" />
          </span>
          <div className="min-w-0">
            <h3 className="font-bold">No approved studies are recruiting</h3>
            <p className="mt-2 text-content text-foreground">
              Each study shows its purpose, pay and recording before you say yes, for example a 20-minute survey on how you revise for an exam.
              Studies you submit stay private until reviewed.
            </p>
            <Link href="/research/new" className="btn-primary mt-4 inline-flex">Create a study</Link>
          </div>
        </div>
      )}
      </SectionPanel>
    </div>
  );
}
