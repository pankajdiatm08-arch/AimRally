import { notFound } from "next/navigation";
import { Award, BadgeCheck, CalendarCheck2, LockKeyhole } from "lucide-react";
import { store } from "@/lib/db";
import { isEnabled } from "@/lib/config/flags";
import PublicResultShare from "@/components/assessments/PublicResultShare";
import SectionPanel from "@/components/layout/SectionPanel";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import { publicBrandText } from "@/config/brand";

export const dynamic = "force-dynamic";
export async function generateMetadata({ params }: { params: Promise<{ code: string }> }) { const { code } = await params; const result = await store().assessments.publicResult(code); return result ? { title: `${result.title} — learner-published result`, description: `Scored ${(result.scoreBps / 100).toFixed(0)}%. ${publicBrandText(result.verificationLabel)}` } : { title: "Result not found" }; }

export default async function PublicAssessmentResultPage({ params }: { params: Promise<{ code: string }> }) {
  const runtimeTerms = await getRuntimeTerms();
  const { code } = await params; const result = await store().assessments.publicResult(code); if (!result) notFound(); const sharing = await isEnabled("enableAssessmentSocialSharing");
  /*
   * 8 Oct design-system pass: the dark green-or-orange gradient with faded
   * white text becomes a header tinted by the outcome — the same meaning,
   * green when the threshold was reached and urgent orange when it was not —
   * with every word at full strength and the outcome on its own chip.
   */
  const tone = result.passed
    ? { band: "border-success/30 bg-success/10", chip: "chip-success" }
    : { band: "border-urgent/30 bg-urgent/10", chip: "chip-urgent" };
  return <div className="mx-auto max-w-3xl space-y-6 py-6">
    <article className="card overflow-hidden">
      <header className={`border-b p-6 sm:p-8 ${tone.band}`}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="eyebrow">{runtimeTerms.learner}-published result</p>
            <h1 className="mt-2 text-3xl font-bold leading-tight sm:text-4xl">{result.title}</h1>
            <p className="mt-2 text-sm text-foreground">Created by {result.creatorName ?? `a verified ${runtimeTerms.partner}`}</p>
          </div>
          <span className="chip-brand">{publicBrandText(result.verificationLabel)}</span>
        </div>
        <div className="mt-6 flex flex-wrap items-end gap-x-8 gap-y-4">
          <div>
            <p className="text-5xl font-bold leading-none tabular-nums">{(result.scoreBps / 100).toFixed(0)}%</p>
            <p className="mt-2 text-sm text-foreground">{result.scorePoints}/{result.maxPoints} points</p>
          </div>
          <div>
            <p className={`${tone.chip} px-3 py-1 text-base`}>{result.passed ? "Pass threshold reached" : "Pass threshold not reached"}</p>
            <p className="mt-2 text-sm text-foreground">Submitted {new Date(result.submittedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</p>
          </div>
        </div>
      </header>
      <div className="space-y-5 p-6 sm:p-8">
        <div className="flex items-start gap-3"><span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-success text-success-foreground" aria-hidden><BadgeCheck className="h-5 w-5" /></span><div><h2 className="font-bold">What this verifies</h2><p className="mt-1 text-sm leading-relaxed text-muted-foreground">The score the platform saved for one automatically graded attempt. It does not prove job competence, a government licence, or the {runtimeTerms.learnerLower}’s identity outside the platform.</p></div></div>
        {result.attendanceConfirmed !== null && <div className="flex items-start gap-3"><span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground" aria-hidden><CalendarCheck2 className="h-5 w-5" /></span><div><h2 className="font-bold">Attendance context</h2><p className="mt-1 text-sm text-muted-foreground">{result.attendanceConfirmed ? `Attendance is confirmed for the linked ${runtimeTerms.classLower}.` : "Attendance was shared, but confirmed attendance was not found."}</p></div></div>}
        {/* 9 Oct colour pass: the learner's own words on the indigo tint with
            a solid edge (was a grey box), so the body is not grey on white. */}
        {result.disclosureText && <div className="rounded-2xl border border-l-4 border-primary/20 border-l-primary bg-accent p-4"><p className="text-xs font-semibold text-accent-foreground">{runtimeTerms.learner} context</p><p className="mt-1 text-sm leading-relaxed text-foreground">{result.disclosureText}</p></div>}
        <div className="flex items-start gap-3 rounded-2xl border border-primary/20 bg-accent p-4"><span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground" aria-hidden><LockKeyhole className="h-5 w-5" /></span><p className="text-sm leading-relaxed text-accent-foreground">The {runtimeTerms.learnerLower} chose to publish this attempt. Their answers, answer key and private assessment history are not public.</p></div>
        {sharing && <PublicResultShare title={result.title} />}
      </div>
    </article>
    {/* The code on a brand panel with its solid chip, not a white card on the canvas. */}
    <SectionPanel tone="brand" icon={Award} title="Verification code">
      <code className="block break-all rounded-xl bg-primary p-3 font-mono text-sm text-primary-foreground">{result.code}</code>
    </SectionPanel>
  </div>;
}
