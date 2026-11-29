"use client";

import { useState } from "react";
import { CheckCircle2, ExternalLink, FileText, Link2, PlayCircle, Plus, ThumbsUp } from "lucide-react";
import type { CampaignWaitingRoom as WaitingRoom } from "@/lib/db";
import SheetSelect from "@/components/ui/SheetSelect";

const KIND_ICON = {
  intro: PlayCircle,
  resource: FileText,
  checklist: CheckCircle2,
  link: Link2,
} as const;

export default function CampaignWaitingRoom({
  campaignId, initialRoom, accepted = false,
}: {
  campaignId: string;
  initialRoom: WaitingRoom;
  /** A partner has accepted: the pool is no longer filling, the class is coming. */
  accepted?: boolean;
}) {
  const [room, setRoom] = useState(initialRoom);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showResourceForm, setShowResourceForm] = useState(false);
  const [resource, setResource] = useState({ kind: "resource" as "intro"|"resource"|"checklist"|"link", title: "", url: "", note: "" });

  async function mutate(body: Record<string, unknown>) {
    setBusy(true); setError(null);
    try {
      const res = await fetch(`/api/campaigns/${campaignId}/waiting-room`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!json.ok) { setError(json.error?.message ?? "Could not update the waiting room."); return false; }
      if (json.data?.room) setRoom(json.data.room as WaitingRoom);
      return true;
    } catch {
      setError("Could not reach the waiting room. Try again.");
      return false;
    } finally { setBusy(false); }
  }

  async function ask() {
    const body = question.trim(); if (body.length < 5) return;
    if (await mutate({ action: "ask", body })) setQuestion("");
  }

  async function addResource() {
    if (resource.title.trim().length < 3) return;
    const ok = await mutate({
      action: "add_resource",
      resource: { ...resource, url: resource.url.trim() || null, note: resource.note.trim() || null },
    });
    if (ok) { setResource({ kind: "resource", title: "", url: "", note: "" }); setShowResourceForm(false); }
  }

  return (
    <section className="card mt-6 overflow-hidden border border-primary/15">
      <div className="border-b border-border bg-primary/5 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            {/* "While the pool fills" was still shown after a partner had
                accepted — a filled pool told it was filling (3 Oct 2026). */}
            <p className="eyebrow">{accepted ? "Before the class" : "While the pool fills"}</p>
            {/*
              "Waiting room", not "Campaign waiting room". `campaigns` is
              the table name, and the eyebrow directly above this already
              says "While the pool fills" — so the one line that leaked
              internal vocabulary was also the one contradicting its own
              heading group.
            */}
            <h2 className="mt-1 text-xl font-bold">Waiting room</h2>
            <p className="mt-1 max-w-xl text-sm text-muted-foreground">
              Use the shared resources, ask the question you most want covered, and vote for the most useful ones.
            </p>
          </div>
          {room.canManage && (
            <button type="button" className="btn-ghost btn-sm" onClick={() => setShowResourceForm((v) => !v)}>
              <Plus className="h-4 w-4" aria-hidden /> Add resource
            </button>
          )}
        </div>
      </div>

      {showResourceForm && room.canManage && (
        <div className="grid gap-3 border-b border-border bg-muted/20 p-5 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="wr-kind">Type</label>
            <SheetSelect id="wr-kind" label="Type" value={resource.kind} onValueChange={(next) => setResource((r) => ({ ...r, kind: next as typeof r.kind }))}
              groups={[{ options: [{ value: "intro", label: "Introduction" }, { value: "resource", label: "Resource" }, { value: "checklist", label: "Checklist" }, { value: "link", label: "Link" }] }]} />
          </div>
          <div>
            <label className="label" htmlFor="wr-title">Title</label>
            <input id="wr-title" className="input" maxLength={160} value={resource.title} onChange={(e) => setResource((r) => ({ ...r, title: e.target.value }))} placeholder="Before-class checklist" />
          </div>
          <div>
            <label className="label" htmlFor="wr-url">HTTPS link (optional)</label>
            <input id="wr-url" className="input" maxLength={1200} value={resource.url} onChange={(e) => setResource((r) => ({ ...r, url: e.target.value }))} placeholder="https://…" />
          </div>
          <div>
            <label className="label" htmlFor="wr-note">Short note (optional)</label>
            <input id="wr-note" className="input" maxLength={1200} value={resource.note} onChange={(e) => setResource((r) => ({ ...r, note: e.target.value }))} placeholder="Read this before submitting your question" />
          </div>
          <div className="sm:col-span-2 flex gap-2">
            <button type="button" className="btn-primary" disabled={busy || resource.title.trim().length < 3} onClick={() => void addResource()}>{busy ? "Saving…" : "Add to waiting room"}</button>
            <button type="button" className="btn-ghost" onClick={() => setShowResourceForm(false)}>Cancel</button>
          </div>
        </div>
      )}

      <div className="grid gap-6 p-5 lg:grid-cols-[0.9fr_1.1fr]">
        <div>
          <h3 className="text-sm font-bold">Resources</h3>
          {room.resources.length === 0 ? (
            <p className="mt-2 rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">No resources yet. Questions can still be submitted now.</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {room.resources.map((item) => {
                const Icon = KIND_ICON[item.kind];
                return <li key={item.id} className="rounded-xl border border-border bg-card p-3">
                  <div className="flex gap-3"><Icon className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden /><div className="min-w-0">
                    <p className="font-bold text-sm">{item.title}</p>
                    {item.note && <p className="mt-1 text-xs text-muted-foreground">{item.note}</p>}
                    {item.url && <a href={item.url} target={item.url.startsWith("http") ? "_blank" : undefined} rel={item.url.startsWith("http") ? "noreferrer" : undefined} className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">Open resource <ExternalLink className="h-3 w-3" aria-hidden /></a>}
                  </div></div>
                </li>;
              })}
            </ul>
          )}
        </div>

        <div>
          <h3 className="text-sm font-bold">Questions learners want covered</h3>
          <div className="mt-3 flex gap-2">
            <textarea className="input min-h-20 flex-1" value={question} maxLength={1000} onChange={(e) => setQuestion(e.target.value)} placeholder="What is the one question you want this class to answer?" aria-label="Question for the waiting room" />
            <button type="button" className="btn-primary self-end" disabled={busy || question.trim().length < 5} onClick={() => void ask()}>Ask</button>
          </div>
          <ul className="mt-3 space-y-2">
            {room.questions.length === 0 && <li className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">No questions yet. Start with the topic that would make this class most useful.</li>}
            {room.questions.map((q) => <li key={q.id} className="rounded-xl border border-border p-3">
              <p className="text-sm">{q.body}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button type="button" className={`btn-ghost btn-sm ${q.voted ? "text-primary" : ""}`} disabled={busy} onClick={() => void mutate({ action: "vote", questionId: q.id, voted: !q.voted })} aria-pressed={q.voted}>
                  <ThumbsUp className="h-3.5 w-3.5" aria-hidden /> {q.votes}
                </button>
                {q.canModerate && <button type="button" className="btn-ghost btn-sm text-muted-foreground" disabled={busy} onClick={() => void mutate({ action: "moderate", questionId: q.id, hidden: true })}>Hide</button>}
              </div>
            </li>)}
          </ul>
        </div>
      </div>
      {error && <p role="alert" className="mx-5 mb-5 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm font-semibold text-destructive">{error}</p>}
    </section>
  );
}
