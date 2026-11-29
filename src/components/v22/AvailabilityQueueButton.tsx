"use client";

import { useState } from "react";

export default function AvailabilityQueueButton({
  mentorId,
  availableNow,
  advisoryEnabled,
  takesAdvisory,
  quickCallMinutes,
}: {
  mentorId: string;
  availableNow: boolean;
  advisoryEnabled: boolean;
  /**
   * ⚠️  THE SECOND ADVISORY DOOR, AND IT WAS LEFT OPEN.
   *
   *     The invitation card on a partner's profile was gated on the
   *     partner's field, but this button was not — it offered "Send a quick
   *     request" straight into `/advisory/new` for ANY available partner,
   *     including exam qualifiers who cannot take a career or workplace
   *     request. Reported from the field: advisory still showing on a BPSC
   *     partner's page.
   *
   *     Fixing one entry point and not the other is how a rule ends up
   *     enforced in three places and bypassable in a fourth. The server
   *     refuses it either way now (152), but a button that leads only to a
   *     refusal is still a broken promise.
   */
  takesAdvisory: boolean;
  quickCallMinutes?: number;
}) {
  const [state, setState] = useState<"idle" | "busy" | "queued" | "available">("idle");
  const [error, setError] = useState("");

  if ((availableNow || state === "available") && advisoryEnabled && takesAdvisory) {
    const duration = quickCallMinutes ? `&duration=${encodeURIComponent(String(quickCallMinutes))}` : "";
    return <a href={`/advisory/new?partner=${encodeURIComponent(mentorId)}${duration}`} className="btn-primary text-sm">Send a quick request</a>;
  }

  async function queue() {
    setState("busy");
    setError("");
    try {
      const response = await fetch("/api/availability/queue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mentorId, expiryHours: 24 }),
      });
      const json = await response.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Could not save that request.");
      // Close the race where the partner became available after this card
      // rendered but before the learner joined the queue.
      setState(json.data.entry.availableNow === true ? "available" : "queued");
    } catch (e) {
      setState("idle");
      setError(e instanceof Error ? e.message : "Could not reach the server.");
    }
  }

  return (
    <div className="relative z-10">
      {state === "queued" ? (
        <span className="inline-flex rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-xs font-medium text-success">We will notify you in-app</span>
      ) : state === "available" ? (
        <span className="inline-flex rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-xs font-medium text-success">They are taking requests now</span>
      ) : (
        <button type="button" className="btn-ghost text-sm" disabled={state === "busy"} onClick={() => void queue()}>
          {state === "busy" ? "Saving..." : "Notify me when available"}
        </button>
      )}
      {error && <p role="alert" className="mt-1 text-xs text-destructive">{error}</p>}
    </div>
  );
}
