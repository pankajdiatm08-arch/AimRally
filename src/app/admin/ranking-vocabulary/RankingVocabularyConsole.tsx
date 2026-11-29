"use client";
import { useEffect, useMemo, useState } from "react";

type Row = { id: string; kind: string; term: string; value: string | null; note: string | null; active: boolean; updatedAt: string };

const KINDS: { kind: string; label: string; valueLabel: string | null }[] = [
  { kind: "concept_link", label: "Related concept (a search for the term also looks for the value)", valueLabel: "Also search for" },
  { kind: "budget_cue", label: "Budget word before an amount (\"under 500\")", valueLabel: null },
  { kind: "budget_cue_after", label: "Budget word after an amount (\"500 max\")", valueLabel: null },
  { kind: "currency", label: "Currency word or sign", valueLabel: null },
  { kind: "day", label: "Day word", valueLabel: "weekend or weekday" },
  { kind: "daypart", label: "Part-of-day word", valueLabel: "morning, afternoon or evening" },
  { kind: "horizon_cue", label: "Horizon word (\"in 3 weeks\")", valueLabel: null },
  { kind: "horizon_unit", label: "Horizon unit", valueLabel: "days per unit" },
  { kind: "urgency", label: "Urgency phrase", valueLabel: "within how many days" },
  { kind: "level", label: "Level word", valueLabel: "1, 2 or 3" },
  { kind: "language", label: "Medium phrase (\"in hindi\")", valueLabel: "language code, e.g. hi" },
  { kind: "intent_noise", label: "Word that carries no subject", valueLabel: null },
  { kind: "exam_stage", label: "Exam stage word", valueLabel: "stage number" },
  { kind: "generic_topic", label: "Topic that says nothing about the subject", valueLabel: null },
  { kind: "goal_noise", label: "Goal word that says nothing specific", valueLabel: null },
];

/**
 * Staff console for 239's ranking vocabulary. Words are DATA: a change here
 * reaches the very next search, with no deploy. Every save, disable and
 * removal needs a reason and writes an audit row.
 */
export default function RankingVocabularyConsole() {
  const [rows, setRows] = useState<Row[]>([]);
  const [kind, setKind] = useState("concept_link");
  const [term, setTerm] = useState("");
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const meta = useMemo(() => KINDS.find((k) => k.kind === kind), [kind]);

  async function load() {
    const res = await fetch("/api/admin/ranking-vocabulary");
    const json = await res.json();
    if (json.ok) setRows(json.data);
  }
  useEffect(() => { void load(); }, []);

  async function send(method: "POST" | "DELETE", body: Record<string, unknown>, done: string) {
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch("/api/admin/ranking-vocabulary", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, reason }) });
      const json = await res.json();
      if (json.ok) {
        await load();
        setMessage(done);
      } else {
        setMessage(json.error?.message ?? "Could not save.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-4xl py-8">
      <h1 className="text-2xl font-bold">Ranking vocabulary</h1>
      <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
        The words personalised ranking reads — related concepts, budget, day and level words — kept as data so staff can
        change them without a deploy. Changes apply to the next search. Classic search does not read this list.
      </p>

      <div className="card mt-6 p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block sm:col-span-2">
            <span className="label">Kind</span>
            <select className="input mt-1" value={kind} onChange={(e) => setKind(e.target.value)}>
              {KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="label">Term</span>
            <input className="input mt-1" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="case interview" />
          </label>
          {meta?.valueLabel && (
            <label className="block">
              <span className="label">{meta.valueLabel}</span>
              <input className="input mt-1" value={value} onChange={(e) => setValue(e.target.value)} placeholder={kind === "concept_link" ? "product analytics" : ""} />
            </label>
          )}
          {kind === "concept_link" && (
            <label className="block sm:col-span-2">
              <span className="label">Why they are related (for staff)</span>
              <input className="input mt-1" value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
          )}
        </div>
        <label className="label mt-3 block" htmlFor="vocab-reason">Audit reason</label>
        <input id="vocab-reason" className="input max-w-xl" value={reason} onChange={(e) => setReason(e.target.value)}
          placeholder="Learners searching case interviews were not finding analytics clinics" />
        <div className="mt-4">
          <button className="btn-primary" disabled={busy || !term.trim() || reason.trim().length < 3 || (!!meta?.valueLabel && !value.trim())}
            onClick={() => void send("POST", { kind, term, value: meta?.valueLabel ? value : null, note: note || null, active: true }, `Saved "${term}".`)}>
            {busy ? "Saving…" : "Save word"}
          </button>
        </div>
      </div>

      {message && <p role="status" className="mt-4 text-sm font-semibold">{message}</p>}

      <table className="mt-6 w-full text-sm">
        <thead>
          <tr className="text-left text-muted-foreground">
            <th className="py-2">Kind</th><th className="py-2">Term</th><th className="py-2">Value</th><th className="py-2">State</th><th className="py-2" />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-t border-border">
              <td className="py-2 font-mono text-xs">{row.kind}</td>
              <td className="py-2 font-mono">{row.term}</td>
              <td className="py-2 font-mono">{row.value ?? ""}</td>
              <td className="py-2">{row.active ? "On" : "Off"}</td>
              <td className="py-2 text-right">
                <button className="btn-ghost text-xs" disabled={busy || reason.trim().length < 3}
                  title={reason.trim().length < 3 ? "Enter an audit reason above first" : undefined}
                  onClick={() => void send("POST", { kind: row.kind, term: row.term, value: row.value, note: row.note, active: !row.active }, `${row.active ? "Disabled" : "Enabled"} "${row.term}".`)}>
                  {row.active ? "Disable" : "Enable"}
                </button>
                <button className="btn-ghost text-xs" disabled={busy || reason.trim().length < 3}
                  onClick={() => void send("DELETE", { id: row.id }, `Removed "${row.term}".`)}>
                  Remove
                </button>
              </td>
            </tr>
          ))}
          {rows.length === 0 && <tr><td colSpan={5} className="py-4 text-center text-muted-foreground">No words yet.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
