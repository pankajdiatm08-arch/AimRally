"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { UserPlus } from "lucide-react";
import SectionPanel from "@/components/layout/SectionPanel";
import { useTerms } from "@/components/terminology/TerminologyProvider";
/* Inviting someone in is how this group forms, so the form sits on a
   marigold panel (9 Oct) as a white card. */
export default function InviteLearnerForm({ requestId }: { requestId: string }) {
  const terms = useTerms();
  const router = useRouter(); const [busy, setBusy] = useState(false); const [message, setMessage] = useState("");
  return <SectionPanel tone="forming" icon={UserPlus} title={`Invite another ${terms.learnerLower}`} description="Use their username. Contact details stay hidden."><form className="card p-5" onSubmit={async (event) => { event.preventDefault(); setBusy(true); setMessage(""); const form = new FormData(event.currentTarget); try { const response = await fetch(`/api/offline-consulting/${requestId}/invite`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: String(form.get("username") ?? "") }) }); const json = await response.json(); if (!json.ok) throw new Error(json.error?.message ?? `Could not invite that ${terms.learnerLower}.`); setMessage("Invitation sent."); (event.currentTarget as HTMLFormElement).reset(); router.refresh(); } catch (error) { setMessage(error instanceof Error ? error.message : "Could not reach the server."); } finally { setBusy(false); } }}><label className="label" htmlFor="offline-invite-username">{terms.learner} username</label><div className="flex flex-col gap-2 sm:flex-row"><input id="offline-invite-username" name="username" className="input" required autoComplete="off" placeholder="learner_username" />{/* Marigold: inviting someone in is the action that makes this group form. */}<button className="btn-accent whitespace-nowrap" disabled={busy}>{busy ? "Inviting…" : "Send invite"}</button></div>{message && <p role="status" className="mt-2 text-sm text-foreground">{message}</p>}</form></SectionPanel>;
}
