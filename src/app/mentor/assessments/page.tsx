import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarDays, ClipboardCheck, Eye, Library, Plus, ShieldCheck } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import { requireRole } from "@/lib/auth/guards";
import { getConfig } from "@/lib/config/flags";
import { creatorAssessments } from "@/lib/assessments/service";

export const metadata = { title: "Assessment studio" };
export const dynamic = "force-dynamic";

export default async function MentorAssessmentsPage() {
  const runtimeTerms = await getRuntimeTerms();
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) return <div className="card mx-auto max-w-lg p-6 text-center"><h1 className="text-xl font-bold">{runtimeTerms.partner} access required</h1><p className="mt-2 text-sm text-muted-foreground">{guard.message}</p><Link href="/login" className="btn-primary mt-4 inline-flex">Sign in</Link></div>;
  const config = await getConfig();
  if (config.flags.enableAssessments !== true) notFound();
  const templates = await creatorAssessments();

  return <div className="space-y-6 py-3">
    {/* 9 Oct colour pass: the system's brand band (`PageHeader`), the same
        indigo as the learner side of this feature (`/assessments`), replacing
        the hand-built `.dashboard-hero`. Same words, same single h1; the
        action is the inverse button that belongs on a brand band. */}
    <PageHeader
      tone="brand"
      icon={ClipboardCheck}
      eyebrow="Assessment studio"
      title="Measure learning without turning it into noise"
      description={<>Build short, private tests, run them on a schedule, and see what your {runtimeTerms.learnersLower} have understood.</>}
      actions={<Link href="/mentor/assessments/new" className="btn-inverse"><Plus className="h-4 w-4" aria-hidden />Create assessment</Link>}
    />

    <SectionPanel tone="brand" icon={ShieldCheck} title="Built to keep results honest">
      {/* "when the feature is enabled" removed: this is a card selling what
          assessments do, and a caveat about our switchboard belongs in neither
          the pitch nor a partner's head. If scheduling is off the control is
          simply absent, which is the rule everywhere else in this product. */}
      <div className="grid gap-4 sm:grid-cols-3"><Info icon={<ShieldCheck />} title="Answers stay hidden">{runtimeTerms.learners} never see the answer key while they sit a test.</Info><Info icon={<CalendarDays />} title="Flexible cadence">Create a one-time run, or a daily or weekly schedule.</Info><Info icon={<Eye />} title={`${runtimeTerms.learner}-controlled sharing`}>Only the {runtimeTerms.learnerLower} can make a result public.</Info></div>
    </SectionPanel>

    <SectionPanel
      tone="brand"
      icon={Library}
      title="Assessment library"
      description="Your templates"
      actions={<span className="chip-brand">{templates.length} template{templates.length === 1 ? "" : "s"}</span>}
    >
      {templates.length ? (
        <div className="grid gap-4 md:grid-cols-2">
          {templates.map((item) => (
            <Link key={item.id} href={`/mentor/assessments/${item.id}`} className="card-interactive group flex flex-col p-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
              {/* Status row in words: whether learners can see it yet, and how
                  runs are created. Two chips, not "draft · manual" in capitals. */}
              <div className="flex flex-wrap items-center gap-2">
                <span className={TEMPLATE_STATUS_CHIP[item.status] ?? "chip"}>{TEMPLATE_STATUS_LABEL[item.status] ?? item.status}</span>
                <span className="chip-brand">{CADENCE_LABEL[item.cadence] ?? item.cadence}</span>
                <span className="chip ml-auto">{item.questionCount} Q</span>
              </div>
              <h3 className="mt-3 text-lg font-bold leading-snug group-hover:text-primary">{item.title}</h3>
              {item.description && <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-muted-foreground">{item.description}</p>}
              <div className="mt-5 grid grid-cols-3 gap-2 border-t border-border pt-4 text-center text-xs"><Stat label="Questions" value={item.questionCount} /><Stat label="Runs" value={item.runCount} /><Stat label="Public proof" value={item.publicResultsAllowed ? "Allowed" : "Private"} /></div>
            </Link>
          ))}
        </div>
      ) : (
        // The empty state on the brand panel: a solid icon chip, what a test
        // is for, one example, one next step.
        <div className="card p-6 sm:p-7">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground" aria-hidden>
              <ClipboardCheck className="h-6 w-6" />
            </span>
            <div className="min-w-0">
              <h3 className="text-lg font-bold">No assessments yet</h3>
              <p className="mt-1 max-w-2xl text-sm leading-relaxed text-foreground">
                A short test shows what your {runtimeTerms.learnersLower} have understood while there is time to teach it again. For example, ten questions after this week&apos;s class.
              </p>
              <Link href="/mentor/assessments/new" className="btn-primary mt-4 inline-flex">Create your first assessment</Link>
            </div>
          </div>
        </div>
      )}
    </SectionPanel>
  </div>;
}

const TEMPLATE_STATUS_LABEL: Record<string, string> = { draft: "Draft", published: "Published", archived: "Archived" };
// By meaning, and SOLID because the status is the thing to act on:
// published reaches learners (green); a draft still needs the partner to act
// before anyone can sit it (urgent); archived is finished (neutral).
const TEMPLATE_STATUS_CHIP: Record<string, string> = {
  draft: "chip-urgent",
  published: "chip-success",
  archived: "chip",
};
const CADENCE_LABEL: Record<string, string> = { manual: "Manual runs", daily: "Daily", weekly: "Weekly" };

// A white card on the brand panel with a SOLID indigo icon chip (the pale
// accent chip vanished against the panel's tint). h3 under the panel's h2.
function Info({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) { return <div className="card p-4"><div className="flex items-center gap-3"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground [&>svg]:h-5 [&>svg]:w-5" aria-hidden>{icon}</span><h3 className="font-bold">{title}</h3></div><p className="mt-2 text-sm text-foreground">{children}</p></div>; }
function Stat({ label, value }: { label: string; value: string | number }) { return <div><p className="font-bold text-foreground">{value}</p><p className="mt-0.5 text-muted-foreground">{label}</p></div>; }
