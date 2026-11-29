"use client";
import { useState } from "react";
import { ListChecks } from "lucide-react";
import type { ResearchParticipantSummary, ResearchQuestion } from "@/lib/db";
import SectionPanel from "@/components/layout/SectionPanel";

/** Status by meaning, always with its word: waiting on you, cleared, or not this study. Solid where it matters (9 Oct). */
function statusChip(status: string): string {
  if (status === "eligible") return "chip-success";
  if (status === "screening") return "chip-urgent";
  return "chip";
}

export default function ParticipantReview({ studyId, initial, questions, exportEnabled }: { studyId: string; initial: ResearchParticipantSummary[]; questions: ResearchQuestion[]; exportEnabled: boolean }) {
  const [rows, setRows] = useState(initial), [msg, setMsg] = useState("");

  async function decide(code: string, eligible: boolean) {
    const r = await fetch(`/api/research/${studyId}/participants`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ participantCode: code, eligible }),
    });
    const j = await r.json();
    if (j.ok) setRows((x) => x.map((v) => v.participantCode === code ? { ...v, status: eligible ? "eligible" : "ineligible" } : v));
    else setMsg(j.error?.message ?? "Could not review participant");
  }

  return (
    <SectionPanel
      tone="brand"
      icon={ListChecks}
      title="Pseudonymous participant screening"
      actions={exportEnabled ? (
        <a className="btn-ghost btn-sm" href={`/api/research/${studyId}/export`} target="_blank" rel="noopener noreferrer">Export approved dataset</a>
      ) : undefined}
    >
    <div className="space-y-4">
      {rows.map((p) => (
        <article key={p.participantCode} className="card p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="break-all font-mono text-base font-bold text-foreground">{p.participantCode}</p>
              <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
                <span className={statusChip(p.status)}>{p.status.charAt(0).toUpperCase() + p.status.slice(1)}</span>
                <span>recording consent {p.recordingConsented ? "yes" : "no"}</span>
              </p>
            </div>
            {p.status === "screening" && (
              <div className="flex flex-wrap gap-2">
                <button className="btn-primary btn-sm" onClick={() => decide(p.participantCode, true)}>Eligible</button>
                <button className="btn-ghost btn-sm" onClick={() => decide(p.participantCode, false)}>Not eligible</button>
              </div>
            )}
          </div>
          <dl className="mt-4 space-y-3 border-t border-border pt-4 text-sm">
            {questions.map((q) => (
              <div key={q.id}>
                <dt className="font-semibold text-foreground">{q.prompt}</dt>
                <dd className="mt-0.5 text-muted-foreground">
                  {Array.isArray(p.screeningAnswers[q.id]) ? (p.screeningAnswers[q.id] as unknown[]).join(", ") : String(p.screeningAnswers[q.id] ?? "—")}
                </dd>
              </div>
            ))}
          </dl>
        </article>
      ))}
      {rows.length === 0 && (
        <div className="card flex gap-4 p-5">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground" aria-hidden>
            <ListChecks className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="font-bold">No one has volunteered yet.</p>
            <p className="mt-1 text-content text-foreground">
              Volunteers appear as codes with their screening answers. Mark each one eligible or not without seeing who they are.
            </p>
          </div>
        </div>
      )}
      {msg && <p role="status" className="text-sm font-medium text-destructive">{msg}</p>}
    </div>
    </SectionPanel>
  );
}
