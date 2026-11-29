"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";

type Envelope = { ok: true } | { ok: false; error?: { message?: string } };

export default function LinkReviewActions({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(null);
    const data = new FormData(event.currentTarget);
    const response = await fetch(`/api/admin/learner-profile-links/${id}`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision: data.get("decision"), note: data.get("note") }),
    });
    const body = await response.json() as Envelope;
    if (!response.ok || !body.ok) setError(!body.ok ? body.error?.message || "Review failed." : "Review failed.");
    else router.refresh();
    setBusy(false);
  }

  return <form onSubmit={submit} className="mt-4 grid gap-3 rounded-xl border border-slate-200 bg-muted p-4 sm:grid-cols-[auto_1fr_auto]">
    <label htmlFor={`link-decision-${id}`}><span className="label">Decision</span><select id={`link-decision-${id}`} name="decision" className="input"><option value="approve">Approve ownership/relevance</option><option value="reject">Reject</option></select></label>
    <label htmlFor={`link-note-${id}`}><span className="label">Audit note</span><input id={`link-note-${id}`} name="note" required minLength={5} maxLength={1200} className="input" placeholder="What was checked?" /></label>
    <button className="btn-primary self-end" disabled={busy}>{busy ? "Saving…" : "Record review"}</button>
    {error && <p role="alert" className="text-xs text-destructive sm:col-span-3">{error}</p>}
  </form>;
}
