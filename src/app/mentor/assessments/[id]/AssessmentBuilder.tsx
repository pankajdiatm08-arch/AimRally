"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarPlus, CheckCircle2, Clock3, Edit3, ListPlus, Send, UserPlus } from "lucide-react";
import type { AssessmentCreatorDetail, AssessmentCreatorQuestion } from "@/lib/db";
import SessionTime from "@/components/common/SessionTime";
import SectionPanel from "@/components/layout/SectionPanel";
import SheetSelect from "@/components/ui/SheetSelect";
import { useTerms } from "@/components/terminology/TerminologyProvider";

const RUN_STATUS_LABEL: Record<string, string> = {
  scheduled: "Scheduled",
  open: "Open",
  closed: "Closed",
  cancelled: "Cancelled",
};
// The same meanings as the learner's list: open = sittable now (green),
// scheduled = coming (brand), closed and cancelled = finished (neutral).
const RUN_STATUS_CHIP: Record<string, string> = {
  scheduled: "chip-brand",
  open: "chip-success",
  closed: "chip",
  cancelled: "chip",
};

export default function AssessmentBuilder({ detail }: { detail: AssessmentCreatorDetail }) {
  const terms = useTerms();
  const router = useRouter();
  const [editing, setEditing] = useState<AssessmentCreatorQuestion | null>(null);
  const [kind, setKind] = useState<"single_choice" | "multiple_choice" | "true_false">("single_choice");
  const [assignRunId, setAssignRunId] = useState("");
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const published = detail.status === "published";
  const [release, setRelease] = useState(detail.resultRelease);
  const [releaseError, setReleaseError] = useState("");

  /**
   * Switching back to "straight after they submit" is refused by the server
   * while marks are held — that would reveal them all at once with no audit
   * row. The refusal explains it, so it is shown verbatim rather than replaced
   * with a generic failure.
   */
  async function setReleaseMode(mode: "immediate" | "on_release") {
    setBusy("release");
    setReleaseError("");
    try {
      const response = await fetch(`/api/assessments/templates/${detail.id}/result-release`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode }),
      });
      const json = await response.json();
      if (!json.ok) { setReleaseError(json.error?.message ?? "Could not change that."); return; }
      setRelease(mode);
      router.refresh();
    } finally { setBusy(""); }
  }
  const activeRuns = useMemo(() => detail.runs.filter((run) => run.status !== "cancelled"), [detail.runs]);

  function beginEdit(question: AssessmentCreatorQuestion) {
    setEditing(question);
    setKind(question.kind);
    setMessage("");
    setError("");
    requestAnimationFrame(() => document.getElementById("question-prompt")?.focus());
  }

  function resetQuestion() { setEditing(null); setKind("single_choice"); setMessage(""); setError(""); }

  async function saveQuestion(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("question"); setMessage(""); setError("");
    // Held BEFORE the first await: React clears `event.currentTarget` once the
    // handler yields, so `event.currentTarget.reset()` after the fetch threw
    // "Cannot read properties of null" on every successful save (9 Oct).
    const formEl = event.currentTarget;
    const form = new FormData(formEl);
    const options = kind === "true_false" ? ["True", "False"] : String(form.get("options") ?? "").split("\n").map((value) => value.trim()).filter(Boolean);
    const correctAnswers = String(form.get("correctAnswers") ?? "").split("\n").map((value) => value.trim()).filter(Boolean);
    try {
      const response = await fetch(`/api/assessments/templates/${detail.id}/questions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ questionId: editing?.id ?? null, sequenceNo: Number(form.get("sequenceNo") ?? 1), kind, prompt: String(form.get("prompt") ?? ""), options, correctAnswers, points: Number(form.get("points") ?? 1), explanation: String(form.get("explanation") ?? "") || null }) });
      const json = await response.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Could not save the question.");
      setMessage(editing ? "Question updated." : "Question added.");
      setEditing(null); setKind("single_choice");
      formEl.reset();
      router.refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not reach the server."); }
    finally { setBusy(""); }
  }

  async function publishTemplate() {
    if (!confirm("Publish this assessment? Questions become locked for this version.")) return;
    setBusy("publish"); setMessage(""); setError("");
    try { const response = await fetch(`/api/assessments/templates/${detail.id}/publish`, { method: "POST" }); const json = await response.json(); if (!json.ok) throw new Error(json.error?.message ?? "Could not publish."); setMessage("Assessment published. You can now create runs and assign learners."); router.refresh(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not reach the server."); }
    finally { setBusy(""); }
  }

  async function createRun(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy("run"); setMessage(""); setError("");
    const formEl = event.currentTarget; const form = new FormData(formEl); const raw = String(form.get("opensAt") ?? "");
    try { const response = await fetch("/api/assessments/runs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ templateId: detail.id, opensAt: new Date(raw).toISOString() }) }); const json = await response.json(); if (!json.ok) throw new Error(json.error?.message ?? "Could not create the run."); setMessage("Assessment run created."); formEl.reset(); router.refresh(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not reach the server."); }
    finally { setBusy(""); }
  }

  async function assignLearner(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy("assign"); setMessage(""); setError("");
    const formEl = event.currentTarget; const form = new FormData(formEl); const runId = String(form.get("runId") ?? "");
    try { const response = await fetch(`/api/assessments/runs/${runId}/assign`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: String(form.get("username") ?? ""), required: form.get("required") === "on" }) }); const json = await response.json(); if (!json.ok) throw new Error(json.error?.message ?? `Could not assign the ${terms.learnerLower}.`); setMessage(`${terms.learner} assigned. The test will appear in their assessment list.`); formEl.reset(); setAssignRunId(""); /* reset() cannot reach SheetSelect's state */ router.refresh(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not reach the server."); }
    finally { setBusy(""); }
  }

  return <div className="space-y-6">
    {/* 9 Oct colour pass: each section is a tinted SectionPanel and its form
        or list is a white card ON it, never a white box on the grey canvas.
        The entity header above (page.tsx) is kept as it was. */}
    {!published && <SectionPanel tone="brand" icon={ListPlus} title="Add objective questions" description={<>{terms.learners} never see the answer key. Copy the correct option&apos;s exact text.</>} actions={<span className="chip-brand-solid">{detail.questions.length}/{detail.questionLimit} active</span>}>
      <form onSubmit={saveQuestion} className="card grid gap-4 p-5 sm:grid-cols-2">
        <div><label className="label" htmlFor="question-sequence">Position</label><input id="question-sequence" name="sequenceNo" className="input" type="number" min={1} max={1000} defaultValue={editing?.sequenceNo ?? detail.questions.length + 1} key={`sequence-${editing?.id ?? "new"}`} /></div>
        {/* A bottom sheet on a phone, the native select from 640px up (SheetSelect). */}
        <div><label className="label" htmlFor="question-kind">Question type</label><SheetSelect id="question-kind" label="Question type" value={kind} onValueChange={(next) => setKind(next as typeof kind)} groups={[{ options: [{ value: "single_choice", label: "Single choice" }, { value: "multiple_choice", label: "Multiple choice" }, { value: "true_false", label: "True or false" }] }]} /></div>
        <div className="sm:col-span-2"><label className="label" htmlFor="question-prompt">Question</label><textarea id="question-prompt" name="prompt" className="input min-h-24" minLength={3} maxLength={2000} required defaultValue={editing?.prompt ?? ""} key={`prompt-${editing?.id ?? "new"}`} /></div>
        {kind !== "true_false" && <div><label className="label" htmlFor="question-options">Options, one per line</label><textarea id="question-options" name="options" className="input min-h-36 font-mono text-sm" required defaultValue={editing?.options.join("\n") ?? ""} key={`options-${editing?.id ?? "new"}`} placeholder={"Option A\nOption B\nOption C"} /></div>}
        <div><label className="label" htmlFor="question-correct">Correct answer{kind === "multiple_choice" ? "s" : ""}, one per line</label><textarea id="question-correct" name="correctAnswers" className="input min-h-36 font-mono text-sm" required defaultValue={editing?.correctAnswers.join("\n") ?? ""} key={`correct-${editing?.id ?? "new"}`} placeholder={kind === "true_false" ? "True" : "Copy the exact correct option text"} /></div>
        <div><label className="label" htmlFor="question-points">Points</label><input id="question-points" name="points" className="input" type="number" min={1} max={100} defaultValue={editing?.points ?? 1} key={`points-${editing?.id ?? "new"}`} /></div>
        <div><label className="label" htmlFor="question-explanation">Explanation after review (optional)</label><input id="question-explanation" name="explanation" className="input" maxLength={1600} defaultValue={editing?.explanation ?? ""} key={`explanation-${editing?.id ?? "new"}`} /></div>
        <div className="sm:col-span-2 flex flex-wrap gap-2"><button className="btn-primary" disabled={busy === "question"}>{busy === "question" ? "Saving..." : editing ? "Update question" : "Add question"}</button>{editing && <button type="button" className="btn-ghost" onClick={resetQuestion}>Cancel edit</button>}</div>
      </form>
      {detail.questions.length > 0 && <><h3 className="mt-6 font-bold text-foreground">Question bank</h3><ol className="mt-3 space-y-3">{detail.questions.map((question) => <li key={question.id} className="rounded-2xl border border-border bg-card p-4"><div className="flex items-start justify-between gap-4"><div className="min-w-0"><p className="eyebrow">Question {question.sequenceNo} ({question.points} point{question.points === 1 ? "" : "s"})</p><p className="mt-1 break-words font-bold">{question.prompt}</p><p className="mt-2 text-sm"><span className="text-muted-foreground">Correct: </span><span className="font-semibold">{question.correctAnswers.join(", ")}</span></p></div><button type="button" className="btn-ghost btn-sm shrink-0" onClick={() => beginEdit(question)}><Edit3 className="h-3.5 w-3.5" aria-hidden />Edit</button></div></li>)}</ol></>}
      {/* The publish step on white with a solid indigo edge: the accent tint
          it used was all but the panel's own colour. */}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-l-4 border-primary/25 border-l-primary bg-card p-4"><p className="text-sm font-medium text-foreground">Publishing locks the questions so they cannot change during a test.</p><button type="button" className="btn-primary" disabled={busy === "publish" || detail.questions.length === 0} onClick={() => void publishTemplate()}><Send className="h-4 w-4" aria-hidden />{busy === "publish" ? "Publishing..." : "Publish assessment"}</button></div>
    </SectionPanel>}

    {/* ── 123: when marks appear. The column existed from 122 and nothing
        could set it, so hold-until-release was unreachable. ── */}
    <SectionPanel tone="brand" icon={Clock3} title="When candidates see their mark" description="On a long window, holding marks stops early finishers sharing what came up.">
      {/* The chosen mode is a SOLID indigo chip and `aria-pressed`, so the
          state is never the colour alone; 44px targets. */}
      <div className="flex flex-wrap gap-2">
        {(["immediate", "on_release"] as const).map((mode) => (
          <button
            key={mode} type="button"
            aria-pressed={release === mode}
            disabled={busy === "release"}
            onClick={() => void setReleaseMode(mode)}
            className={release === mode ? RELEASE_CHIP.on : RELEASE_CHIP.off}
          >
            {mode === "immediate" ? "Straight after they submit" : "When I release them"}
          </button>
        ))}
      </div>
      {releaseError && <p role="alert" className="mt-2 text-sm font-semibold text-destructive">{releaseError}</p>}
    </SectionPanel>

    {published && <SectionPanel tone="brand" icon={CalendarPlus} title="Schedule and assign"><div className="grid gap-5 lg:grid-cols-2"><form onSubmit={createRun} className="card p-5"><div className="flex items-center gap-3"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground"><CalendarPlus className="h-5 w-5" aria-hidden /></span><h3 className="text-lg font-bold">Create a test window</h3></div><p className="mt-2 text-sm text-muted-foreground">It closes after the open window you set.</p><div className="mt-4"><label className="label" htmlFor="assessment-run-opens">Opens at</label><input id="assessment-run-opens" name="opensAt" className="input" type="datetime-local" required /></div><button className="btn-primary mt-4" disabled={busy === "run"}>{busy === "run" ? "Creating..." : "Create run"}</button></form>
      {/* Assigning is an invitation, so its chip is the marigold of a group
          forming; the run window beside it keeps the brand indigo. */}
      <form onSubmit={assignLearner} className="card p-5"><div className="flex items-center gap-3"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-forming text-forming-foreground"><UserPlus className="h-5 w-5" aria-hidden /></span><h3 className="text-lg font-bold">Assign a {terms.learnerLower}</h3></div><p className="mt-2 text-sm text-muted-foreground">Add them by username. No contact details are shared.</p><div className="mt-4"><label className="label" htmlFor="assessment-run-id">Run</label><SheetSelect id="assessment-run-id" name="runId" label="Run" required value={assignRunId} onValueChange={setAssignRunId} groups={[{ options: [{ value: "", label: "Choose a run" }, ...activeRuns.map((run) => ({ value: run.id, label: new Date(run.opensAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) }))] }]} /></div><div className="mt-3"><label className="label" htmlFor="assessment-learner-username">{terms.learner} username</label><input id="assessment-learner-username" name="username" className="input" minLength={3} maxLength={40} required placeholder="learner_username" /></div><label className="mt-3 flex gap-2 text-sm"><input type="checkbox" name="required" /><span>Mark this as a required class/cohort check.</span></label><button className="btn-primary mt-4" disabled={busy === "assign" || activeRuns.length === 0}>{busy === "assign" ? "Assigning..." : "Assign learner"}</button></form>
    </div></SectionPanel>}

    {published && <SectionPanel tone="brand" icon={CheckCircle2} title="Runs and participation">{detail.runs.length ? <div className="card overflow-x-auto p-4"><table className="w-full min-w-[620px] text-left text-sm"><thead><tr className="border-b border-border text-sm font-semibold text-muted-foreground"><th className="pb-3 pr-3">Opens</th><th className="pb-3 pr-3">Closes</th><th className="pb-3">Source</th><th className="pb-3">Status</th><th className="pb-3 text-right">Assigned</th><th className="pb-3 text-right">Submitted</th><th className="pb-3 text-right">Report</th></tr></thead><tbody>{detail.runs.map((run) => <tr key={run.id} className="border-b border-border align-top last:border-0">{/* `<SessionTime>`, the only component that renders an instant, in
          the zone the template was scheduled in — it printed the server's
          (or the browser's) clock unlabelled before. */}<td className="py-3 pr-3"><SessionTime utc={run.opensAt} canonicalTz={detail.cadenceTimezone || "Asia/Kolkata"} /></td><td className="py-3 pr-3"><SessionTime utc={run.closesAt} canonicalTz={detail.cadenceTimezone || "Asia/Kolkata"} /></td><td className="py-3 capitalize">{run.source}</td><td className="py-3"><span className={RUN_STATUS_CHIP[run.status] ?? "chip"}>{RUN_STATUS_LABEL[run.status] ?? run.status}</span></td><td className="py-3 text-right tabular-nums">{run.assignedCount}</td><td className="py-3 text-right tabular-nums">{run.submittedCount}</td>{/* Where the marks, the share links and the item analysis live (122). */}<td className="py-3 text-right"><a className="rounded font-semibold text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" href={`/mentor/assessments/runs/${run.id}`}>Open</a></td></tr>)}</tbody></table></div> : <div className="card p-5"><p className="text-sm text-foreground">No runs yet. Create one above, or your daily or weekly schedule will.</p></div>}</SectionPanel>}

    {(message || error) && <div className={error ? "notice-error font-semibold" : "notice-success font-semibold"} role={error ? "alert" : "status"}>{error || message}</div>}
  </div>;
}

// Whole class strings in a lookup, never assembled: Tailwind's scan cannot
// see a built name. The selected mode is solid indigo; the other is a white
// chip on the panel's tint.
const RELEASE_CHIP = {
  on: "chip-brand-solid min-h-[2.75rem] px-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
  off: "chip min-h-[2.75rem] bg-card px-4 hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
} as const;
