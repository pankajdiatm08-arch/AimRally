"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarPlus } from "lucide-react";
import SectionPanel from "@/components/layout/SectionPanel";
import { useTerms } from "@/components/terminology/TerminologyProvider";

export default function AdvisoryActions({
  requestId, canAccept, canDecline, canCancel, budgetMaxPaise, desiredStartAt,
}: {
  requestId: string;
  canAccept: boolean;
  canDecline: boolean;
  canCancel: boolean;
  budgetMaxPaise: number;
  desiredStartAt: string | null;
}) {
  const terms = useTerms();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const suggestedLocal = desiredStartAt
    ? new Date(new Date(desiredStartAt).getTime() - new Date(desiredStartAt).getTimezoneOffset() * 60000).toISOString().slice(0, 16)
    : "";

  async function mutate(path: string, body: Record<string, unknown>) {
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/advisory/${requestId}/${path}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const json = await response.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Could not complete that action.");
      if (json.data?.sessionId) router.push(`/sessions/${json.data.sessionId}`);
      else router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not reach the server.");
    } finally { setBusy(false); }
  }

  return (
    <div className="space-y-4">
      {/* Marigold: a request waiting for a partner to take it up is the
          "forming" moment, the same tone the list gives "Requests you can
          help with". The form itself stays a white card on the panel. */}
      {canAccept && (
        <SectionPanel tone="forming" icon={CalendarPlus} title="Offer a private advisory session" description="Use general experience and public information. Never ask for internal documents, credentials or confidential project detail.">
        <form className="card p-5" onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const local = String(form.get("scheduledAt") ?? "");
          void mutate("accept", {
            scheduledAt: new Date(local).toISOString(),
            pricePaise: Math.round(Number(form.get("priceRupees") ?? 0) * 100),
            partnerNote: String(form.get("partnerNote") ?? "") || undefined,
          });
        }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className="label" htmlFor="offer-time">Date and time</label><input id="offer-time" name="scheduledAt" type="datetime-local" className="input" defaultValue={suggestedLocal} required /></div>
            <div><label className="label" htmlFor="offer-price">Price (₹)</label><input id="offer-price" name="priceRupees" type="number" className="input" min={0} max={budgetMaxPaise > 0 ? Math.floor(budgetMaxPaise / 100) : undefined} defaultValue={budgetMaxPaise > 0 ? Math.floor(budgetMaxPaise / 100) : 0} required /></div>
          </div>
          <div className="mt-3"><label className="label" htmlFor="offer-note">What you will cover (optional)</label><textarea id="offer-note" name="partnerNote" className="input min-h-24" maxLength={1200} /></div>
          <button className="btn-primary mt-3" disabled={busy}>{busy ? "Scheduling…" : `Accept as ${terms.advisor}`}</button>
        </form>
        </SectionPanel>
      )}
      {canDecline && <button className="btn-ghost" disabled={busy} onClick={() => void mutate("decline", { note: "Not a suitable fit at this time." })}>Decline request</button>}
      {canCancel && <button className="btn-danger" disabled={busy} onClick={() => void mutate("cancel", { reason: "Cancelled by learner" })}>Cancel request</button>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
