"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

type Props = { id: string };
type Envelope = { ok: true } | { ok: false; error?: { message?: string } };

export default function EndorsementActions({ id }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function respond(accept: boolean) {
    const note = window.prompt(accept ? "Optional note for the learner" : "Why are you declining?", "") ?? "";
    setBusy(true); setError(null);
    const response = await fetch(`/api/credentials/endorsements/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ accept, note: note || null }) });
    const body = await response.json() as Envelope;
    if (!response.ok || !body.ok) setError(!body.ok ? body.error?.message || "Could not respond." : "Could not respond.");
    else router.refresh();
    setBusy(false);
  }
  return <div className="mt-4"><div className="flex flex-wrap gap-2"><button type="button" className="btn-primary text-sm" disabled={busy} onClick={() => respond(true)}>Confirm I taught this</button><button type="button" className="btn-ghost text-sm" disabled={busy} onClick={() => respond(false)}>Decline</button></div>{error && <p className="mt-2 text-sm text-destructive" role="alert">{error}</p>}</div>;
}
