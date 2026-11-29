"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Handshake, MailOpen } from "lucide-react";
import SectionPanel from "@/components/layout/SectionPanel";
import { useTerms } from "@/components/terminology/TerminologyProvider";

/*
 * An invitation waiting on an answer is the "forming" moment — marigold
 * panels (9 Oct), the way invites are coloured everywhere else. The buttons
 * sit on the tint; the cancel control stays a plain destructive ghost.
 */
export default function OfflineConsultingActions({ requestId, canAccept, canDecline, canCancel, invitedLearner }: { requestId: string; canAccept: boolean; canDecline: boolean; canCancel: boolean; invitedLearner: boolean }) {
  const terms = useTerms();
  const router = useRouter(); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  async function post(path: string, body: Record<string, unknown>) {
    setBusy(true); setError("");
    try { const response = await fetch(`/api/offline-consulting/${requestId}/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); const json = await response.json(); if (!json.ok) throw new Error(json.error?.message ?? "Could not complete that action."); router.refresh(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not reach the server."); }
    finally { setBusy(false); }
  }
  return <div className="space-y-3">
    {(canAccept || canDecline) && <SectionPanel tone="forming" icon={Handshake} title={`Respond as ${terms.partner}`} description="Accepting confirms the date, area and itemised quote. No payment is taken yet."><div className="flex flex-wrap gap-2">{canAccept && <button className="btn-primary" disabled={busy} onClick={() => void post("action", { action: "accept" })}>Accept invitation</button>}{canDecline && <button className="btn-ghost bg-card" disabled={busy} onClick={() => void post("action", { action: "decline", reason: "Not available for this engagement." })}>Decline</button>}</div></SectionPanel>}
    {invitedLearner && <SectionPanel tone="forming" icon={MailOpen} title={`You were invited as a ${terms.learnerLower}`}><div className="flex flex-wrap gap-2"><button className="btn-primary" disabled={busy} onClick={() => void post("respond", { accept: true })}>Join this engagement</button><button className="btn-ghost bg-card" disabled={busy} onClick={() => void post("respond", { accept: false })}>Decline</button></div></SectionPanel>}
    {canCancel && <button className="btn-ghost border-destructive/40 bg-card text-destructive hover:border-destructive/60 hover:bg-destructive/10 hover:text-destructive" disabled={busy} onClick={() => { const reason = window.prompt("Why are you cancelling? This is recorded for the participants."); if (reason) void post("action", { action: "cancel", reason }); }}>Cancel invitation</button>}
    {error && <p role="alert" className="text-sm font-semibold text-destructive">{error}</p>}
  </div>;
}
