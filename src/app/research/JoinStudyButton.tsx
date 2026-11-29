"use client";
import { useEffect, useState } from "react";
import type { ResearchQuestion } from "@/lib/db";
import SheetSelect from "@/components/ui/SheetSelect";

export default function JoinStudyButton({ id, recordingPolicy }: { id: string; recordingPolicy: string }) {
  const [consent, setConsent] = useState(false),
    [record, setRecord] = useState(false),
    [msg, setMsg] = useState(""),
    [questions, setQuestions] = useState<ResearchQuestion[]>([]),
    [answers, setAnswers] = useState<Record<string, unknown>>({});

  useEffect(() => {
    void fetch(`/api/research/${id}/questions`, { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => { if (j.ok) setQuestions(j.data.questions); })
      .catch(() => undefined);
  }, [id]);

  function set(id: string, v: unknown) {
    setAnswers((a) => ({ ...a, [id]: v }));
  }

  function field(q: ResearchQuestion) {
    if (q.responseType === "yes_no")
      return (
        <SheetSelect id={`study-${id}-q-${q.id}`} label={q.prompt} ariaLabel={q.prompt} value={String(answers[q.id] ?? "")} onValueChange={(v) => set(q.id, v)} required={q.required}
          groups={[{ options: [{ value: "", label: "Choose" }, { value: "yes", label: "Yes" }, { value: "no", label: "No" }] }]} />
      );
    if (q.responseType === "number")
      return (
        <input className="input" aria-label={q.prompt} type="number" value={String(answers[q.id] ?? "")} onChange={(e) => set(q.id, e.target.value === "" ? "" : Number(e.target.value))} required={q.required} />
      );
    if (q.responseType === "single_choice")
      return (
        <SheetSelect id={`study-${id}-q-${q.id}`} label={q.prompt} ariaLabel={q.prompt} value={String(answers[q.id] ?? "")} onValueChange={(v) => set(q.id, v)} required={q.required}
          groups={[{ options: [{ value: "", label: "Choose" }, ...q.options.map((o) => ({ value: o, label: o }))] }]} />
      );
    if (q.responseType === "multi_choice")
      return (
        <div className="space-y-1">
          {q.options.map((o) => (
            <label key={o} className="flex min-h-[2.75rem] items-center gap-2 rounded-xl border border-border bg-card px-3 text-sm text-foreground">
              <input
                type="checkbox"
                className="h-4 w-4"
                aria-label={`${q.prompt}: ${o}`}
                checked={Array.isArray(answers[q.id]) && (answers[q.id] as string[]).includes(o)}
                onChange={(e) => {
                  const prev = Array.isArray(answers[q.id]) ? answers[q.id] as string[] : [];
                  set(q.id, e.target.checked ? [...prev, o] : prev.filter((x) => x !== o));
                }}
              />
              {o}
            </label>
          ))}
        </div>
      );
    return (
      <textarea className="input min-h-20" aria-label={q.prompt} value={String(answers[q.id] ?? "")} onChange={(e) => set(q.id, e.target.value)} required={q.required} />
    );
  }

  async function join() {
    const missing = questions.some((q) => q.required && (!(q.id in answers) || answers[q.id] === "" || (Array.isArray(answers[q.id]) && (answers[q.id] as unknown[]).length === 0)));
    if (missing) { setMsg("Please answer all required questions."); return; }
    const r = await fetch(`/api/research/${id}/join`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ answers, consent, recordingConsent: record }),
    });
    const j = await r.json();
    setMsg(j.ok ? `Screening submitted. Participant code: ${j.data.participantCode}` : j.error?.message ?? "Could not join");
  }

  return (
    <div className="mt-4 space-y-3 border-t border-border pt-4">
      {questions.map((q) => (
        <div key={q.id}>
          <label className="label">{q.prompt}{q.required ? " *" : ""}</label>
          {field(q)}
        </div>
      ))}
      <label className="flex items-start gap-2 text-sm text-foreground">
        <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" aria-label="Consent to research screening" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
        I read the participant information and consent to screening.
      </label>
      {recordingPolicy !== "none" && (
        <label className="flex items-start gap-2 text-sm text-foreground">
          <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" aria-label="Consent to research recording" checked={record} onChange={(e) => setRecord(e.target.checked)} />
          I separately consent to recording if selected.
        </label>
      )}
      <button className="btn-primary" disabled={!consent || (recordingPolicy === "required" && !record)} onClick={join}>
        Volunteer for screening
      </button>
      {msg && <p role="status" className="notice-info">{msg}</p>}
    </div>
  );
}
