"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CircleCheck, CirclePause, Clock, Loader, TriangleAlert } from "lucide-react";
import SectionPanel from "@/components/layout/SectionPanel";
import type { LeadRunRow, LeadSourceRow } from "@/lib/db/types";
import { isSettledRunStatus, settledRunLabel } from "@/lib/leadops/runStatus";
import { sourceFailureAction, sourceFailureLabel } from "@/lib/leadops/sourceHealth";
import SessionTime from "@/components/common/SessionTime";

/**
 * What a run is doing, said in words rather than in a raw enum.
 *
 * ⚠️  "QUEUED" IS NOT "FINISHED WITH NOTHING", AND THE UI HAS TO SAY SO
 *     (218). A queued run has fetched nothing yet, so rendering its zero
 *     counts beside a neutral label reads as "your search found nobody".
 *     That was the specific dishonesty to avoid when the fan-out moved
 *     off the request path.
 */
function RunStatus({ run }: { run: LeadRunRow }) {
  if (run.status === "queued") {
    return (
      <span className="chip">
        <Clock className="mr-1 h-3.5 w-3.5" aria-hidden />
        Queued — nothing fetched yet
      </span>
    );
  }
  if (run.status === "running") {
    return (
      <span className="chip">
        <Loader className="mr-1 h-3.5 w-3.5" aria-hidden />
        Running{run.attempts > 1 ? ` · attempt ${run.attempts}` : ""}
      </span>
    );
  }
  if (run.status === "failed") {
    return (
      <span className="chip-urgent">
        <TriangleAlert className="mr-1 h-3.5 w-3.5" aria-hidden />
        Every source failed
      </span>
    );
  }
  // Not a failure and not "finished" (243 · S3 #123): some sources worked.
  if (run.status === "partial") {
    const failed = run.sourceResults.filter((r) => r.status === "failed").length;
    const of = run.sourceResults.length || run.sourceIds.length;
    return (
      <span className="chip">
        <TriangleAlert className="mr-1 h-3.5 w-3.5" aria-hidden />
        {settledRunLabel("partial", failed, of)}
      </span>
    );
  }
  return (
    <span className="chip-success">
      <CircleCheck className="mr-1 h-3.5 w-3.5" aria-hidden />
      Finished
    </span>
  );
}

/**
 * Each source, with the switch that stops it.
 *
 * ⚠️  FLIPPING THE SWITCH REQUIRES A REASON, AND THE REASON GOES TO THE
 *     AUDIT LOG. "Who turned this on" is the first question after a
 *     connector misbehaves, and a toggle with no reason cannot answer it.
 */
export default function SourceList({
  sources,
  runs,
}: {
  sources: LeadSourceRow[];
  runs: LeadRunRow[];
}) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [error, setError] = useState("");

  async function toggle(source: LeadSourceRow) {
    const reason = (reasons[source.id] ?? "").trim();
    setBusyId(source.id);
    setError("");
    try {
      const res = await fetch("/api/sales/sources", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceId: source.id, enabled: !source.enabled, reason }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "That could not be changed.");
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not reach the server.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      {error && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      )}

      {/* 9 Oct: the source cards on a brand panel. No panel title: each card
          carries its own heading, and a "Sources" h2 above them would
          duplicate the band's h1. */}
      <SectionPanel tone="brand">
      {sources.length === 0 ? (
        <div className="card p-8 text-center">
          <p className="font-semibold">No sources configured.</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Nothing is being read from anywhere.
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {sources.map((s) => {
            const reason = reasons[s.id] ?? "";
            const busy = busyId === s.id;
            return (
              <li key={s.id} className="card p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-bold">{s.label}</h2>
                      {s.enabled ? (
                        <span className="chip-success">
                          <CircleCheck className="mr-1 h-3.5 w-3.5" aria-hidden />
                          Running
                        </span>
                      ) : (
                        <span className="chip">
                          <CirclePause className="mr-1 h-3.5 w-3.5" aria-hidden />
                          Switched off
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {s.platform} · {s.connector.replace(/_/g, " ")} ·{" "}
                      {s.authMode.replace(/_/g, " ")} · keeps signals{" "}
                      {s.retentionDays} days
                    </p>
                    <p className="mt-2 rounded-xl border border-primary/25 bg-accent p-3 text-sm text-accent-foreground">
                      <span className="font-semibold">What authorises this: </span>
                      {s.authorisationNote}
                    </p>
                    {/* Instants through `<SessionTime>` in India time, the
                        lead page's convention (they rendered in the
                        browser's own locale and zone before). */}
                    <p className="mt-2 text-xs text-muted-foreground">
                      {s.signalCount} signal{s.signalCount === 1 ? "" : "s"} collected
                      {s.lastSuccessAt
                        ? <> · last succeeded <SessionTime utc={s.lastSuccessAt} canonicalTz="Asia/Kolkata" /></>
                        : " · never run"}
                    </p>
                    {/* The source's OWN health (243 · S3 #122): what went wrong and what to do. */}
                    {s.lastStatus === "failed" ? (
                      <div className="mt-1 text-xs">
                        <p className="font-medium text-destructive">
                          Last run failed · {sourceFailureLabel(s.lastFailureKind)}
                          {s.lastError ? `: ${s.lastError}` : ""}
                        </p>
                        <p className="mt-0.5 text-muted-foreground">
                          What to do: {sourceFailureAction(s.connector, s.lastFailureKind)}
                        </p>
                      </div>
                    ) : (
                      s.lastError && (
                        <p className="mt-1 text-xs font-medium text-destructive">
                          Last error: {s.lastError}
                        </p>
                      )
                    )}
                  </div>

                  <div className="w-full max-w-xs space-y-2">
                    <label className="label" htmlFor={`reason-${s.id}`}>
                      {s.enabled ? "Why switch this off?" : "Why switch this on?"}
                    </label>
                    <input
                      id={`reason-${s.id}`}
                      className="input"
                      value={reason}
                      onChange={(e) =>
                        setReasons((prev) => ({ ...prev, [s.id]: e.target.value }))
                      }
                    />
                    <button
                      type="button"
                      className={s.enabled ? "btn-danger w-full" : "btn-primary w-full"}
                      disabled={busy || reason.trim().length < 10}
                      onClick={() => toggle(s)}
                    >
                      {s.enabled ? "Switch off" : "Switch on"}
                    </button>
                    {reason.trim().length > 0 && reason.trim().length < 10 && (
                      <p className="text-xs text-muted-foreground">
                        A few more words — this goes in the audit log.
                      </p>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      </SectionPanel>

      {/* SectionPanel's classes by hand: the heading id stays as it was. */}
      <section className="section-panel section-panel-brand" aria-labelledby="leadops-runs" data-section-tone="brand">
        <div className="mb-4 flex min-w-0 items-start gap-3">
          <span className="section-panel-icon" aria-hidden>
            <Clock className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h2 id="leadops-runs" className="section-panel-title">
              Recent searches
            </h2>
            <p className="mt-0.5 text-sm text-foreground">
              Searches run in the background, so a new one shows{" "}
              <strong>Queued</strong> until it is picked up.
            </p>
          </div>
        </div>
        {runs.length === 0 ? (
          <p className="card p-4 text-sm text-muted-foreground">Nothing has been run yet.</p>
        ) : (
          <ul className="space-y-2">
            {runs.map((r) => (
              <li key={r.id} className="card p-4 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium">
                    {r.platforms.join(", ") || "no platform"} · looking for{" "}
                    {r.targetPersona}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    <SessionTime utc={r.startedAt} canonicalTz="Asia/Kolkata" />
                  </span>
                </div>
                <p className="mt-1 flex flex-wrap items-center gap-2">
                  <RunStatus run={r} />
                  {r.requestedByLabel && (
                    <span className="text-xs text-muted-foreground">
                      asked for by {r.requestedByLabel}
                    </span>
                  )}
                </p>
                {/*
                  ⚠️  COUNTS ONLY ONCE THERE ARE COUNTS. A queued run's
                      zeroes are not a result, and showing "0 new" next to
                      "Queued" is how somebody concludes the search found
                      nobody and stops looking.
                */}
                {isSettledRunStatus(r.status) && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {r.insertedCount} new · {r.mergedCount} matched somebody we
                    already had · {r.skippedCount} already known
                  </p>
                )}
                {/* How each source did (243 · S3 #48). Runs before 243 have none. */}
                {r.sourceResults.length > 0 && (
                  <ul className="mt-2 space-y-1 text-xs" aria-label="How each source did">
                    {r.sourceResults.map((sr) => (
                      <li key={sr.sourceId} className="rounded-lg border border-border px-2 py-1">
                        <span className="font-medium">{sr.label || "Source"}</span>
                        {" · "}
                        {sr.status === "success" ? (
                          <span className="text-muted-foreground">
                            {sr.found} found · {sr.inserted} new · {sr.known} already known
                            {sr.refused ? ` · ${sr.refused} refused` : ""}
                          </span>
                        ) : sr.status === "skipped" ? (
                          <span className="text-muted-foreground">
                            skipped{sr.error ? `: ${sr.error}` : ""}
                          </span>
                        ) : (
                          <>
                            <span className="font-medium text-destructive">
                              failed · {sourceFailureLabel(sr.kind)}
                              {sr.error ? `: ${sr.error}` : ""}
                            </span>
                            {sr.action && (
                              <span className="mt-0.5 block text-muted-foreground">
                                What to do: {sr.action}
                              </span>
                            )}
                          </>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {r.error && r.sourceResults.length === 0 && (
                  <p className="mt-1 text-xs font-medium text-destructive">{r.error}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
