"use client";
import { useState } from "react";
import Link from "next/link";
import { BellRing, X } from "lucide-react";
import type { PoolRequestSummary } from "@/lib/db";

/**
 * One standing request per row. Match counts are the only thing shown —
 * never who matched, matching the same reasoning `partner_demand_summary`
 * already uses for aggregate-only demand.
 */
export default function MyPoolRequests({ initial }: { initial: PoolRequestSummary[] }) {
  const [requests, setRequests] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const open = requests.filter((r) => r.poolStatus === "open");
  if (open.length === 0) return null;

  async function cancel(signalId: string) {
    setBusy(signalId);
    try {
      const response = await fetch(`/api/pool-requests/${signalId}`, { method: "DELETE" });
      const json = await response.json();
      if (json.ok) setRequests((prev) => prev.filter((r) => r.signalId !== signalId));
    } finally { setBusy(null); }
  }

  return (
    <section className="card p-5 sm:p-6">
      <div className="flex items-center gap-2"><BellRing className="h-4 w-4 text-primary" aria-hidden /><h2 className="font-bold">Spots you are holding</h2></div>
      <p className="mt-1 text-xs text-muted-foreground">You will be told the moment someone else searches the same thing. Nothing is charged and no group forms until you open one.</p>
      <ul className="mt-4 space-y-3">
        {open.map((request) => (
          <li key={request.signalId} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3">
            <div>
              <p className="text-sm font-bold">{request.queryText}</p>
              <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                <span>
                  {request.matchCount === 0
                    ? "No matches yet"
                    : `${request.matchCount} learner${request.matchCount === 1 ? "" : "s"} want${request.matchCount === 1 ? "s" : ""} this too`}
                </span>
                {request.poolExpiresAt && <span>Others can find it until {new Date(request.poolExpiresAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</span>}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {request.matchCount > 0 && (
                <Link
                  href={`/campaigns/new?title=${encodeURIComponent(request.queryText)}${request.verticalKey ? `&vertical=${encodeURIComponent(request.verticalKey)}` : ""}&poolSignalId=${request.signalId}`}
                  className="btn-primary text-xs"
                >
                  Open a real pool
                </Link>
              )}
              <button type="button" className="btn-ghost gap-1 text-xs" disabled={busy === request.signalId} onClick={() => void cancel(request.signalId)}>
                <X className="h-3.5 w-3.5" aria-hidden />Cancel
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
