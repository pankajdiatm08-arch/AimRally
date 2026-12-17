"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export default function CampaignControlPanel({
  campaignId,
  canOptOut,
  canRequestReplacement,
  canExtend,
  pendingOffer,
}: {
  campaignId: string;
  canOptOut: boolean;
  canRequestReplacement: boolean;
  canExtend: boolean;
  pendingOffer: { id: string; transferKind: string; expiresAt: string } | null;
}) {
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [slots, setSlots] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function post(path: string, body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await response.json();
      if (!json.ok) {
        setError(json.error?.message ?? "Could not update this campaign.");
        return;
      }
      router.refresh();
    } catch {
      setError("Could not reach the server. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (!canOptOut && !canRequestReplacement && !canExtend && !pendingOffer) return null;

  return (
    <section className="card mt-6 border border-urgent/30 bg-urgent/5 p-5">
      <h2 className="font-bold">Delivery controls</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        These controls are available only before delivery begins. Payment custody stays with AimRally.
      </p>
      {pendingOffer && (
        <div className="mt-4 rounded-xl border border-primary/30 bg-primary/5 p-4">
          <p className="font-semibold">You have been asked to take over this campaign</p>
          <p className="mt-1 text-sm text-muted-foreground">Accept to receive {pendingOffer.transferKind === "owner" ? "campaign ownership" : "teaching lead"} controls. Declining passes it back for reassignment.</p>
          <div className="mt-3 flex gap-2">
            <button type="button" className="btn-primary" disabled={busy} onClick={() => void post(`/api/campaigns/${campaignId}/control/offer`, { offerId: pendingOffer.id, decision: "accept" })}>Accept</button>
            <button type="button" className="btn-ghost" disabled={busy} onClick={() => void post(`/api/campaigns/${campaignId}/control/offer`, { offerId: pendingOffer.id, decision: "decline" })}>Decline</button>
          </div>
        </div>
      )}
      <label className="label mt-4" htmlFor="control-reason">Reason</label>
      <textarea
        id="control-reason"
        className="input mt-1 min-h-20"
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        minLength={10}
        maxLength={500}
        placeholder="Explain the change for the audit record"
      />
      <div className="mt-3 flex flex-wrap gap-2">
        {canOptOut && (
          <button
            type="button"
            className="btn-ghost"
            disabled={busy || reason.trim().length < 10}
            onClick={() => void post(`/api/campaigns/${campaignId}/control/opt-out`, { reason })}
          >
            Opt out
          </button>
        )}
        {canRequestReplacement && (
          <>
            <label className="sr-only" htmlFor="replacement-slots">Replacement mentor slots</label>
            <input
              id="replacement-slots"
              className="input w-24"
              type="number"
              min={1}
              max={10}
              value={slots}
              onChange={(event) => setSlots(Number(event.target.value) || 1)}
            />
            <button
              type="button"
              className="btn-primary"
              disabled={busy || reason.trim().length < 10}
              onClick={() => void post(`/api/campaigns/${campaignId}/mentor-replacement`, { requestedSlots: slots, reason })}
            >
              Find mentor
            </button>
          </>
        )}
        {canExtend && (
          <button
            type="button"
            className="btn-primary"
            disabled={busy || reason.trim().length < 10}
            onClick={() => void post(`/api/campaigns/${campaignId}/control/extend`, { reason })}
          >
            Extend pool
          </button>
        )}
      </div>
      {error && <p role="alert" className="mt-3 text-sm font-semibold text-destructive">{error}</p>}
    </section>
  );
}
