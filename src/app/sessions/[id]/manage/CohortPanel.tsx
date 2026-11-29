"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { School } from "lucide-react";
import SectionPanel from "@/components/layout/SectionPanel";

type Option = { cohortId: string; name: string | null; institutionName: string | null };

/**
 * Show this class to a cohort.
 *
 * ⚠️  ATTACHING IS VISIBILITY, NOT ENROLMENT, and the panel says so. A mentor
 *     putting a class in front of a forty-student roster will otherwise
 *     assume those forty are now booked — they are not, and each still buys
 *     their own seat. A cohort holds no money and cannot charge anybody.
 */
export default function CohortPanel({
  sessionId,
  attached,
  available,
}: {
  sessionId: string;
  attached: Option[];
  available: Option[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");

  const attachedIds = new Set(attached.map((a) => a.cohortId));
  const canAttach = available.filter((c) => !attachedIds.has(c.cohortId));

  async function change(cohortId: string, attach: boolean) {
    setBusy(cohortId);
    setErr("");
    try {
      // Detach carries the id in the query string — a DELETE body is widely
      // dropped in transit.
      const res = attach
        ? await fetch(`/api/cohorts/${cohortId}/sessions`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ sessionId }),
          })
        : await fetch(
            `/api/cohorts/${cohortId}/sessions?sessionId=${encodeURIComponent(sessionId)}`,
            { method: "DELETE" }
          );
      const json = await res.json();
      if (json.ok) router.refresh();
      else setErr(json.error?.message ?? "Could not change that.");
    } catch {
      setErr("Could not reach the server. Nothing changed.");
    } finally {
      setBusy("");
    }
  }

  // Nothing to show and nothing to offer: a mentor on no cohorts does not
  // need to be told about a feature they cannot use here.
  if (attached.length === 0 && canAttach.length === 0) return null;

  return (
    // 9 Oct: a brand panel with the lists on a white card.
    <SectionPanel
      tone="brand"
      icon={School}
      title="Cohorts"
      description="A college or coaching centre's own group. Showing this class to one lists it for them; it enrols nobody, and each learner buys their own seat."
    >
    <div className="card p-5">
      {attached.length > 0 && (
        // Shown-to cohorts on the indigo tint: a live, chosen state.
        <ul className="divide-y divide-primary/15 rounded-xl border border-primary/25 bg-accent text-accent-foreground">
          {attached.map((c) => (
            <li key={c.cohortId} className="flex flex-wrap items-baseline justify-between gap-2 p-3">
              <span className="min-w-0 flex-1">
                <span className="text-sm font-bold">{c.name}</span>
                <span className="ml-2 text-sm">{c.institutionName}</span>
              </span>
              <button
                className="btn-ghost text-xs"
                onClick={() => void change(c.cohortId, false)}
                disabled={busy !== ""}
              >
                {busy === c.cohortId ? "…" : "Remove"}
              </button>
            </li>
          ))}
        </ul>
      )}

      {canAttach.length > 0 && (
        <div className={attached.length > 0 ? "mt-4" : ""}>
          <p className="label">Show it to</p>
          <div className="mt-1 flex flex-wrap gap-2">
            {canAttach.map((c) => (
              <button
                key={c.cohortId}
                className="btn-ghost text-xs"
                onClick={() => void change(c.cohortId, true)}
                disabled={busy !== ""}
              >
                {busy === c.cohortId ? "Adding…" : `${c.name} · ${c.institutionName}`}
              </button>
            ))}
          </div>
          <p className="mt-2 text-sm text-muted-foreground">
            Only cohorts in the same track as this class can take it.
          </p>
        </div>
      )}

      {err && <p role="alert" className="mt-3 text-sm text-destructive">{err}</p>}
    </div>
    </SectionPanel>
  );
}
