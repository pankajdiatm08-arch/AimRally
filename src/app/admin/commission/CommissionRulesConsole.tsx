"use client";

import { useMemo, useState } from "react";
import { Plus, Pencil, Trash2 } from "lucide-react";
import type { PlatformFeeRule } from "@/lib/db";

// ⚠️  A NEW RULE STARTS AT NO COMMISSION, NOT AT 5%. This used to prefill
//     `feeBps: 500`, so an admin who filled in the targeting fields and saved
//     without touching the rate created a live 5% rule they never chose. The
//     rate is the one field on this form that must be entered deliberately,
//     and zero is the only safe default for a number that takes money.
const blank = {
  id: null as string | null, name: "", priority: 100, enabled: true, feeBps: 0,
  sessionId: "", mentorId: "", verticalKey: "", minAmountRupees: "", maxAmountRupees: "",
  minSeriesIndex: "", maxSeriesIndex: "", minSeriesOccurrences: "", maxSeriesOccurrences: "",
  mentorIncidentKind: "" as "" | "cancelled" | "no_show" | "cancelled_or_no_show",
  minMentorIncidents: "", incidentLookbackDays: "", reason: "",
};
type Draft = typeof blank;

const percent = (bps: number) => `${(bps / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}%`;
const numOrNull = (value: string) => value.trim() === "" ? null : Number(value);
const paiseOrNull = (value: string) => value.trim() === "" ? null : Math.round(Number(value) * 100);

function fromRule(r: PlatformFeeRule): Draft {
  const rupees = (p: number | null) => p == null ? "" : String(p / 100);
  return {
    id: r.id, name: r.name, priority: r.priority, enabled: r.enabled, feeBps: r.feeBps,
    sessionId: r.sessionId ?? "", mentorId: r.mentorId ?? "", verticalKey: r.verticalKey ?? "",
    minAmountRupees: rupees(r.minAmountPaise), maxAmountRupees: rupees(r.maxAmountPaise),
    minSeriesIndex: r.minSeriesIndex == null ? "" : String(r.minSeriesIndex),
    maxSeriesIndex: r.maxSeriesIndex == null ? "" : String(r.maxSeriesIndex),
    minSeriesOccurrences: r.minSeriesOccurrences == null ? "" : String(r.minSeriesOccurrences),
    maxSeriesOccurrences: r.maxSeriesOccurrences == null ? "" : String(r.maxSeriesOccurrences),
    mentorIncidentKind: r.mentorIncidentKind ?? "",
    minMentorIncidents: r.minMentorIncidents == null ? "" : String(r.minMentorIncidents),
    incidentLookbackDays: r.incidentLookbackDays == null ? "" : String(r.incidentLookbackDays),
    reason: "",
  };
}

function conditionSummary(r: PlatformFeeRule): string[] {
  const bits: string[] = [];
  if (r.sessionId) bits.push(`session ${r.sessionId.slice(0, 8)}…`);
  if (r.mentorId) bits.push(`mentor ${r.mentorId.slice(0, 8)}…`);
  if (r.verticalKey) bits.push(`track ${r.verticalKey}`);
  if (r.minAmountPaise != null) bits.push(`session price ≥ ₹${(r.minAmountPaise / 100).toLocaleString("en-IN")}`);
  if (r.maxAmountPaise != null) bits.push(`session price < ₹${(r.maxAmountPaise / 100).toLocaleString("en-IN")}`);
  if (r.minSeriesIndex != null || r.maxSeriesIndex != null) bits.push(`series position ${r.minSeriesIndex ?? 1}–${r.maxSeriesIndex ?? "+"}`);
  if (r.minSeriesOccurrences != null || r.maxSeriesOccurrences != null) bits.push(`series size ${r.minSeriesOccurrences ?? 2}–${r.maxSeriesOccurrences ?? "+"}`);
  if (r.mentorIncidentKind) bits.push(`${r.minMentorIncidents ?? 1}+ prior ${r.mentorIncidentKind.replaceAll("_", " ")}${r.incidentLookbackDays ? ` / ${r.incidentLookbackDays}d` : ""}`);
  return bits.length ? bits : ["all paid sessions that reach this priority"];
}

export default function CommissionRulesConsole({ initialRules, verticals }: { initialRules: PlatformFeeRule[]; verticals: { key: string; label: string }[] }) {
  const [rules, setRules] = useState(initialRules);
  const [draft, setDraft] = useState<Draft>(blank);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const ordered = useMemo(() => [...rules].sort((a,b) => b.priority - a.priority), [rules]);

  const field = (key: keyof Draft, value: Draft[keyof Draft]) => setDraft((d) => ({ ...d, [key]: value }));
  async function refresh() {
    const response = await fetch("/api/admin/commission-rules", { cache: "no-store" });
    const body = await response.json();
    if (!body.ok) throw new Error(body.error?.message ?? "Could not refresh commission rules.");
    setRules(body.data.rules ?? []);
  }
  async function save() {
    setBusy(true); setError(""); setMessage("");
    try {
      const payload = {
        id: draft.id || null, name: draft.name.trim(), priority: Number(draft.priority), enabled: draft.enabled,
        feeBps: Number(draft.feeBps), sessionId: draft.sessionId.trim() || null, mentorId: draft.mentorId.trim() || null,
        verticalKey: draft.verticalKey || null, minAmountPaise: paiseOrNull(draft.minAmountRupees), maxAmountPaise: paiseOrNull(draft.maxAmountRupees),
        minSeriesIndex: numOrNull(draft.minSeriesIndex), maxSeriesIndex: numOrNull(draft.maxSeriesIndex),
        minSeriesOccurrences: numOrNull(draft.minSeriesOccurrences), maxSeriesOccurrences: numOrNull(draft.maxSeriesOccurrences),
        mentorIncidentKind: draft.mentorIncidentKind || null, minMentorIncidents: numOrNull(draft.minMentorIncidents),
        incidentLookbackDays: numOrNull(draft.incidentLookbackDays), reason: draft.reason.trim(),
      };
      const response = await fetch("/api/admin/commission-rules", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const body = await response.json(); if (!body.ok) throw new Error(body.error?.message ?? "Could not save rule.");
      await refresh(); setOpen(false); setDraft(blank); setMessage(draft.id ? "Rule replaced with a new effective-dated version." : "Rule added.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save rule."); }
    finally { setBusy(false); }
  }
  async function retire(rule: PlatformFeeRule) {
    const reason = window.prompt(`Why are you retiring “${rule.name}”?`);
    if (!reason) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/admin/commission-rules", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: rule.id, reason }) });
      const body = await response.json(); if (!body.ok) throw new Error(body.error?.message ?? "Could not retire rule.");
      await refresh(); setMessage("Rule retired. Existing orders keep their fee snapshot.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not retire rule."); }
    finally { setBusy(false); }
  }

  return <div className="mx-auto max-w-6xl space-y-6 py-4">
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div><p className="eyebrow">Finance</p><h1 className="mt-1 text-3xl font-bold">Commission rules</h1><p className="mt-2 max-w-3xl text-sm text-muted-foreground">Higher priority wins. Rules are effective-dated and the chosen rule is snapshotted onto every order. The Platform commission feature flag remains the global/per-mentor kill switch.</p></div>
      <button className="btn-primary" onClick={() => { setDraft(blank); setOpen(true); }}><Plus className="h-4 w-4"/>Add rule</button>
    </header>
    {message && <p className="notice-success text-sm">{message}</p>}{error && <p role="alert" className="notice-danger text-sm">{error}</p>}
    <div className="grid gap-3">
      {ordered.map((r) => <article key={r.id} className="card p-5">
        <div className="flex flex-wrap items-start justify-between gap-4"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h2 className="font-bold">{r.name}</h2><span className="chip-brand">{percent(r.feeBps)}</span><span className="chip">priority {r.priority}</span>{!r.enabled && <span className="chip">disabled</span>}</div><p className="mt-2 text-sm text-muted-foreground">{conditionSummary(r).join(" · ")}</p><p className="mt-2 text-xs text-muted-foreground">{r.note ?? "No operator note"}</p></div><div className="flex gap-2"><button className="btn-ghost btn-sm" disabled={busy} onClick={() => { setDraft(fromRule(r)); setOpen(true); }}><Pencil className="h-3.5 w-3.5"/>Edit</button><button className="btn-ghost btn-sm text-destructive" disabled={busy} onClick={() => void retire(r)}><Trash2 className="h-3.5 w-3.5"/>Retire</button></div></div>
      </article>)}
    </div>
    {open && <div className="card-raised p-5 sm:p-6"><div className="flex items-center justify-between gap-3"><div><p className="eyebrow">{draft.id ? "Replace effective version" : "New rule"}</p><h2 className="text-xl font-bold">Rule conditions</h2></div><button className="btn-ghost btn-sm" onClick={() => setOpen(false)}>Close</button></div>
      <div className="mt-5 grid gap-4 md:grid-cols-3">
        <label className="md:col-span-2"><span className="label">Rule name</span><input className="input" value={draft.name} onChange={(e)=>field("name",e.target.value)}/></label>
        <label><span className="label">Priority (higher wins)</span><input type="number" className="input" value={draft.priority} onChange={(e)=>field("priority",Number(e.target.value))}/></label>
        <label><span className="label">Commission %</span><input type="number" min="0" max="30" step="0.25" className="input" value={draft.feeBps/100} onChange={(e)=>field("feeBps",Math.round(Number(e.target.value)*100))}/></label>
        <label><span className="label">Track (optional)</span><select className="input" value={draft.verticalKey} onChange={(e)=>field("verticalKey",e.target.value)}><option value="">Any track</option>{verticals.map(v=><option key={v.key} value={v.key}>{v.label}</option>)}</select></label>
        <label className="flex items-center gap-2 pt-6 text-sm font-bold"><input type="checkbox" checked={draft.enabled} onChange={(e)=>field("enabled",e.target.checked)}/>Rule enabled</label>
        <label><span className="label">Mentor user ID (optional)</span><input className="input" placeholder="UUID" value={draft.mentorId} onChange={(e)=>field("mentorId",e.target.value)}/></label>
        <label><span className="label">Session ID (optional)</span><input className="input" placeholder="UUID" value={draft.sessionId} onChange={(e)=>field("sessionId",e.target.value)}/></label>
        <div className="hidden md:block" />
        <label><span className="label">Minimum session price ₹</span><input type="number" min="0" className="input" value={draft.minAmountRupees} onChange={(e)=>field("minAmountRupees",e.target.value)}/></label>
        <label><span className="label">Maximum session price ₹ (exclusive)</span><input type="number" min="0" className="input" value={draft.maxAmountRupees} onChange={(e)=>field("maxAmountRupees",e.target.value)}/></label>
        <div />
        <label><span className="label">Series position from</span><input type="number" min="1" className="input" value={draft.minSeriesIndex} onChange={(e)=>field("minSeriesIndex",e.target.value)}/></label>
        <label><span className="label">Series position to</span><input type="number" min="1" className="input" value={draft.maxSeriesIndex} onChange={(e)=>field("maxSeriesIndex",e.target.value)}/></label>
        <div />
        <label><span className="label">Series size from</span><input type="number" min="2" className="input" value={draft.minSeriesOccurrences} onChange={(e)=>field("minSeriesOccurrences",e.target.value)}/></label>
        <label><span className="label">Series size to</span><input type="number" min="2" className="input" value={draft.maxSeriesOccurrences} onChange={(e)=>field("maxSeriesOccurrences",e.target.value)}/></label>
        <div />
        <label><span className="label">Prior mentor incident</span><select className="input" value={draft.mentorIncidentKind} onChange={(e)=>field("mentorIncidentKind",e.target.value as Draft["mentorIncidentKind"])}><option value="">Not a condition</option><option value="cancelled_or_no_show">Cancellation or no-show</option><option value="no_show">No-show only</option><option value="cancelled">Mentor cancellation only</option></select></label>
        <label><span className="label">Minimum incidents</span><input type="number" min="1" className="input" value={draft.minMentorIncidents} onChange={(e)=>field("minMentorIncidents",e.target.value)}/></label>
        <label><span className="label">Lookback days (blank = all history)</span><input type="number" min="1" max="3650" className="input" value={draft.incidentLookbackDays} onChange={(e)=>field("incidentLookbackDays",e.target.value)}/></label>
        <label className="md:col-span-3"><span className="label">Reason / audit note</span><textarea className="input min-h-24" value={draft.reason} onChange={(e)=>field("reason",e.target.value)} placeholder="Why this pricing rule exists or is changing"/></label>
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-3"><button className="btn-primary" disabled={busy || draft.name.trim().length<3 || draft.reason.trim().length<5} onClick={() => void save()}>{busy ? "Saving…" : draft.id ? "Replace rule" : "Add rule"}</button><p className="text-xs text-muted-foreground">Maximum commission is database-capped at 30%. A matching narrower rule wins only when its priority is higher.</p></div>
    </div>}
  </div>;
}
