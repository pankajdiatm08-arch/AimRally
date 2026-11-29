"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarClock, CheckCircle2, Eye, LockKeyhole, Shuffle } from "lucide-react";
import { useTerms } from "@/components/terminology/TerminologyProvider";
import { INSTRUCTION_LABEL, INSTRUCTION_LANGUAGES } from "@/config/instruction";
import SheetSelect from "@/components/ui/SheetSelect";

type Choice = { id: string; label: string };

/** How long a run stays open. Values are minutes, the unit the API takes. */
const WINDOW_CHOICES = [
  { value: "60", label: "1 hour" },
  { value: "360", label: "6 hours" },
  { value: "1440", label: "24 hours" },
  { value: "4320", label: "3 days" },
  { value: "10080", label: "7 days" },
];

export default function AssessmentTemplateForm({
  verticals,
  sessions,
  cohorts,
  scheduledEnabled,
  randomizationEnabled,
  publicResultsEnabled,
}: {
  verticals: Choice[];
  sessions: Choice[];
  cohorts: Choice[];
  scheduledEnabled: boolean;
  randomizationEnabled: boolean;
  publicResultsEnabled: boolean;
}) {
  const terms = useTerms();
  const router = useRouter();
  const [scope, setScope] = useState<"none" | "session" | "cohort">("none");
  const [cadence, setCadence] = useState<"manual" | "daily" | "weekly">("manual");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const scopeOptions = useMemo(() => scope === "session" ? sessions : scope === "cohort" ? cohorts : [], [scope, sessions, cohorts]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const form = new FormData(event.currentTarget);
    const linkedId = String(form.get("linkedId") ?? "");
    const firstRun = String(form.get("nextRunAt") ?? "");
    const passPercent = Number(form.get("passPercent") ?? 40);
    const payload = {
      sessionId: scope === "session" && linkedId ? linkedId : null,
      cohortId: scope === "cohort" && linkedId ? linkedId : null,
      title: String(form.get("title") ?? ""),
      description: String(form.get("description") ?? "") || null,
      verticalKey: String(form.get("verticalKey") ?? "") || null,
      language: String(form.get("language") ?? "en"),
      cadence,
      nextRunAt: cadence === "manual" || !firstRun ? null : new Date(firstRun).toISOString(),
      cadenceTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata",
      windowMinutes: Number(form.get("windowMinutes") ?? 1440),
      durationMinutes: Number(form.get("durationMinutes") ?? 30),
      questionLimit: Number(form.get("questionLimit") ?? 10),
      randomizeQuestions: randomizationEnabled && form.get("randomizeQuestions") === "on",
      randomizeOptions: randomizationEnabled && form.get("randomizeOptions") === "on",
      unannounced: scheduledEnabled && form.get("unannounced") === "on",
      passBps: Math.round(passPercent * 100),
      maxAttempts: Number(form.get("maxAttempts") ?? 1),
      publicResultsAllowed: publicResultsEnabled && form.get("publicResultsAllowed") === "on",
      attendanceShareAllowed: publicResultsEnabled && scope === "session" && form.get("attendanceShareAllowed") === "on",
    };
    try {
      const response = await fetch("/api/assessments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const json = await response.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Could not create the assessment.");
      router.push(`/mentor/assessments/${json.data.id}`);
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not reach the server.");
    } finally { setBusy(false); }
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      <section className="card p-5 sm:p-6">
        <h2 className="text-lg font-bold">1. Assessment purpose</h2>
        <p className="mt-1 text-sm text-muted-foreground">Say what it checks, so a {terms.learnerLower} knows why they are sitting it.</p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2"><label className="label" htmlFor="assessment-title">Title</label><input id="assessment-title" name="title" className="input" minLength={5} maxLength={160} required placeholder="Weekly SQL interview knowledge check" /></div>
          <div className="sm:col-span-2"><label className="label" htmlFor="assessment-description">What this test measures</label><textarea id="assessment-description" name="description" className="input min-h-28" maxLength={1600} placeholder="State the skills, stage of learning and intended use of the result." /></div>
          {/* Bottom sheets on a phone, native selects from 640px up (SheetSelect). Same ids and names, read by FormData as before. */}
          <div><label className="label" htmlFor="assessment-vertical">Track</label><SheetSelect id="assessment-vertical" name="verticalKey" label="Track" groups={[{ options: [{ value: "", label: "General" }, ...verticals.map((item) => ({ value: item.id, label: item.label }))] }]} /></div>
          <div><label className="label" htmlFor="assessment-language">{INSTRUCTION_LABEL}</label><SheetSelect id="assessment-language" name="language" label={INSTRUCTION_LABEL} defaultValue="en" groups={[{ options: INSTRUCTION_LANGUAGES.map((l) => ({ value: l.code, label: l.label })) }]} /></div>
        </div>
      </section>

      <section className="card p-5 sm:p-6">
        <h2 className="text-lg font-bold">2. Who is it for?</h2>
        <p className="mt-1 text-sm text-muted-foreground">Keep it independent, connect it to one class, or make it available to a cohort.</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {/* The radio is visually hidden, so the card carries both its focus
              ring (`has-[:focus-visible]`) and its chosen state — a tick as
              well as the edge, so the choice never rests on colour alone. */}
          {(["none", "session", "cohort"] as const).map((value) => <label key={value} className={`cursor-pointer rounded-2xl border p-4 transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/40 ${scope === value ? "border-primary bg-accent ring-2 ring-ring/20" : "border-border bg-card hover:border-primary/50"}`}><input className="sr-only" type="radio" name="scope" checked={scope === value} onChange={() => setScope(value)} /><span className="flex items-center justify-between gap-2 font-bold">{value === "none" ? "Direct assignment" : value === "session" ? "Linked class" : "Linked cohort"}{scope === value && <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" aria-hidden />}</span><span className="mt-1 block text-sm text-muted-foreground">{value === "none" ? "Invite learners by username." : value === "session" ? "Eligible class learners can see it." : "Active cohort learners can see it."}</span></label>)}
        </div>
        {scope !== "none" && <div className="mt-4"><label className="label" htmlFor="assessment-linked">Choose {scope}</label>{/* `key`: a new scope starts unchosen, as the native select did when its chosen option left the list. */}<SheetSelect key={scope} id="assessment-linked" name="linkedId" label={`Choose ${scope}`} required groups={[{ options: [{ value: "", label: "Select..." }, ...scopeOptions.map((item) => ({ value: item.id, label: item.label }))] }]} />{scopeOptions.length === 0 && <p className="mt-2 text-xs font-medium text-urgent">No eligible {scope}s are available. Choose direct assignment or create one first.</p>}</div>}
      </section>

      <section className="card p-5 sm:p-6">
        <h2 className="text-lg font-bold">3. Timing and scoring</h2>
        <p className="mt-1 text-sm text-muted-foreground">How long each attempt lasts, how long a run stays open, and what counts as a pass.</p>
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <div><label className="label" htmlFor="assessment-cadence">Cadence</label><SheetSelect id="assessment-cadence" label="Cadence" value={cadence} onValueChange={(next) => setCadence(next as typeof cadence)} groups={[{ options: [{ value: "manual", label: "Create runs manually" }, ...(scheduledEnabled ? [{ value: "daily", label: "Daily" }, { value: "weekly", label: "Weekly" }] : [])] }]} /></div>
          <div><label className="label" htmlFor="assessment-duration">Attempt duration</label><div className="relative"><input id="assessment-duration" name="durationMinutes" className="input pr-16" type="number" min={5} max={240} defaultValue={30} /><span className="pointer-events-none absolute right-3 top-2.5 text-xs text-muted-foreground">minutes</span></div></div>
          {/* A choice in hours and days, not "1440 minutes" (9 Oct capture
              review). The values are still minutes, so `windowMinutes` reaches
              the API exactly as before; all five sit inside its 10–10080 range. */}
          <div><label className="label" htmlFor="assessment-window">Open for</label><SheetSelect id="assessment-window" name="windowMinutes" label="Open for" defaultValue="1440" groups={[{ options: WINDOW_CHOICES }]} /></div>
          {cadence !== "manual" && <div className="sm:col-span-2"><label className="label" htmlFor="assessment-next-run">First run</label><input id="assessment-next-run" name="nextRunAt" className="input" type="datetime-local" required /></div>}
          <div><label className="label" htmlFor="assessment-question-limit">Questions per run</label><input id="assessment-question-limit" name="questionLimit" className="input" type="number" min={1} max={100} defaultValue={10} /></div>
          <div><label className="label" htmlFor="assessment-pass">Pass threshold</label><div className="relative"><input id="assessment-pass" name="passPercent" className="input pr-10" type="number" min={0} max={100} defaultValue={40} /><span className="pointer-events-none absolute right-3 top-2.5 text-xs text-muted-foreground">%</span></div></div>
          <div><label className="label" htmlFor="assessment-attempts">Maximum attempts</label><input id="assessment-attempts" name="maxAttempts" className="input" type="number" min={1} max={10} defaultValue={1} /></div>
        </div>
        {randomizationEnabled && <div className="mt-5 grid gap-3 sm:grid-cols-2"><Toggle name="randomizeQuestions" icon={<Shuffle className="h-4 w-4" />} title="Randomize question order">Each run draws its own mix from your questions.</Toggle><Toggle name="randomizeOptions" icon={<Shuffle className="h-4 w-4" />} title="Randomize option order">Options are shuffled; the right answer stays right.</Toggle></div>}
        {scheduledEnabled && cadence !== "manual" && <label className="mt-3 flex gap-3 rounded-2xl border border-border p-4 text-sm"><input type="checkbox" name="unannounced" /><span><strong>Unannounced knowledge check.</strong><span className="mt-1 block text-muted-foreground">Use only if {terms.learnersLower} have agreed to it. It still opens only in its window.</span></span></label>}
      </section>

      <section className="card p-5 sm:p-6">
        <h2 className="text-lg font-bold">4. {terms.learner}-controlled proof</h2>
        <p className="mt-1 text-sm text-muted-foreground">Results are private. These only let a {terms.learnerLower} share a result; nothing is published automatically.</p>
        {publicResultsEnabled ? <div className="mt-4 space-y-3"><Toggle name="publicResultsAllowed" icon={<Eye className="h-4 w-4" />} title="Allow learner-published result links">They choose whether to share one scored result.</Toggle>{scope === "session" && <Toggle name="attendanceShareAllowed" icon={<CalendarClock className="h-4 w-4" />} title="Allow optional attendance context">They may add confirmed attendance to a shared result.</Toggle>}</div> : <div className="mt-4 flex gap-3 rounded-2xl border border-l-4 border-primary/25 border-l-primary bg-accent p-4 text-sm text-accent-foreground"><LockKeyhole className="h-5 w-5 shrink-0 text-primary" aria-hidden /><p>Scores stay private to each learner. Nothing from this assessment can be published.</p></div>}
      </section>

      {error && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm font-semibold text-destructive">{error}</p>}
      <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-muted-foreground">You will add questions and publish on the next screen.</p><button className="btn-primary min-w-44" disabled={busy}>{busy ? "Creating..." : "Create assessment"}</button></div>
    </form>
  );
}

function Toggle({ name, icon, title, children }: { name: string; icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return <label className="flex cursor-pointer gap-3 rounded-2xl border border-border p-4 text-sm hover:border-primary/50"><input type="checkbox" name={name} defaultChecked /><span className="min-w-0"><span className="flex items-center gap-2 font-bold text-foreground">{icon}{title}</span><span className="mt-1 block text-muted-foreground">{children}</span></span></label>;
}
