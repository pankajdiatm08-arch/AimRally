import { notFound } from "next/navigation";
import Link from "next/link";
import { AlertTriangle, Award, CalendarClock, CheckCircle2, ClipboardCheck, LockKeyhole } from "lucide-react";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { learnerAssessments } from "@/lib/assessments/service";
import AssessmentStartButton from "@/components/assessments/AssessmentStartButton";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";

export const metadata = { title: "Assessments" };
export const dynamic = "force-dynamic";

export default async function AssessmentsPage() {
  const runtimeTerms = await getRuntimeTerms();
  const identity = await getIdentity();
  if (!identity) return <div className="card p-6">Sign in to view your assessments. <Link href="/login" className="font-bold text-primary underline">Sign in</Link></div>;
  if (!(await isEnabled("enableAssessments"))) notFound();
  const runs = await learnerAssessments();
  return <div className="space-y-6 py-3">
    {/* 9 Oct colour pass: the system's brand band (`PageHeader`), not a
        hand-built indigo hero — same words, same single h1. */}
    <PageHeader
      tone="brand"
      icon={ClipboardCheck}
      eyebrow="Private by default, share only by choice"
      title="Knowledge checks and verified results"
      description="Short tests that stay private unless you share a result, and a shared result never shows your answers."
    />
    <SectionPanel tone="brand" icon={LockKeyhole} title="Your results stay yours">
      <div className="grid gap-4 sm:grid-cols-3"><Info icon={<LockKeyhole />} title="Private first">A {runtimeTerms.partnerLower} or institution cannot make your result public.</Info><Info icon={<ClipboardCheck />} title="Fair marking">Every answer is marked against a fixed key.</Info><Info icon={<Award />} title="Portable proof">Share one result as a verified link, on LinkedIn or a portfolio.</Info></div>
    </SectionPanel>
    {/* "Assigned and eligible tests" is the needle `shoot-screens` 40 reads, and
        "No assessment is assigned yet" the one it must NOT see — keep both word
        for word. The first stays OUTSIDE the `runs.length ?` conditional (the
        panel's description), exactly as it was. */}
    <SectionPanel tone="brand" icon={CalendarClock} title="Your assessments" description="Assigned and eligible tests">
      {runs.length ? (
        <div className="grid gap-4 md:grid-cols-2">
          {runs.map((run) => (
            // An open test is the one to act on now, so its card carries the
            // brand ring as well as the "Open now" chip (the progress page's
            // "Next up" treatment) — never colour alone. A solid ring: a 30%
            // ring all but vanished on the panel's indigo tint.
            <article key={run.runId} className={`card flex flex-col p-5 ${run.runStatus === "open" ? "ring-2 ring-primary" : ""}`}>
              <div className="flex-1">
                {/* Status row first, in words: the run's state, then the mark
                    once there is one. A pass is a solid green chip and says so;
                    a mark under the line is a solid urgent chip, and says so. */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className={RUN_STATUS_CHIP[run.runStatus] ?? "chip"}>{RUN_STATUS_LABEL[run.runStatus] ?? run.runStatus}</span>
                  {run.scoreBps !== null && (
                    <span className={run.passed === true ? "chip-success" : "chip-urgent"}>
                      {run.passed === true ? <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> : <AlertTriangle className="h-3.5 w-3.5" aria-hidden />}
                      {run.passed === true ? "Passed, " : run.passed === false ? "Not passed, " : ""}
                      {(run.scoreBps / 100).toFixed(0)}%
                    </span>
                  )}
                </div>
                <h3 className="mt-3 text-lg font-bold leading-snug">{run.title}</h3>
                {run.creatorName && <p className="mt-1 text-sm text-muted-foreground">Set by {run.creatorName}</p>}
                {run.description && <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-muted-foreground">{run.description}</p>}
                <p className="mt-4 flex items-start gap-2 text-sm">
                  <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
                  <span>{new Date(run.opensAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })} – {new Date(run.closesAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</span>
                </p>
                {run.publicCode && (
                  <Link href={`/results/${run.publicCode}`} className="mt-3 inline-flex rounded text-sm font-semibold text-primary underline underline-offset-2 hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
                    View published result
                  </Link>
                )}
              </div>
              <div className="mt-5 border-t border-border pt-4"><AssessmentStartButton runId={run.runId} existingAttemptId={run.attemptId} /></div>
            </article>
          ))}
        </div>
      ) : (
        // The empty state on the brand panel: a solid icon chip, what tests are
        // for, one example, one next step (the advisory page's shape).
        <div className="card p-6 sm:p-7">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground" aria-hidden>
              <ClipboardCheck className="h-6 w-6" />
            </span>
            <div className="min-w-0">
              <h3 className="text-lg font-bold">No assessment is assigned yet</h3>
              <p className="mt-1 max-w-2xl text-sm leading-relaxed text-foreground">
                Short tests show what has stuck before the real exam. Yours will appear here, for example a weekly mock your {runtimeTerms.partnerLower} sets for your batch.
              </p>
              <Link href="/discover" className="btn-primary mt-4 inline-flex">Find a class</Link>
            </div>
          </div>
        </div>
      )}
    </SectionPanel>
  </div>;
}

const RUN_STATUS_LABEL: Record<string, string> = {
  scheduled: "Scheduled",
  open: "Open now",
  closed: "Closed",
  cancelled: "Cancelled",
};
// By meaning: open = ready to sit (green, as "ready" is product-wide),
// scheduled = coming (brand tint), closed and cancelled = finished (neutral).
const RUN_STATUS_CHIP: Record<string, string> = {
  scheduled: "chip-brand",
  open: "chip-success",
  closed: "chip",
  cancelled: "chip",
};
// A white card on the brand panel with a SOLID indigo icon chip (9 Oct: the
// pale accent chip vanished against the panel's tint). h3 under the panel's h2.
function Info({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) { return <div className="card p-4"><div className="flex items-center gap-3"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground [&>svg]:h-5 [&>svg]:w-5" aria-hidden>{icon}</span><h3 className="font-bold">{title}</h3></div><p className="mt-2 text-sm text-foreground">{children}</p></div>; }
