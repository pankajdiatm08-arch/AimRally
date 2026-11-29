"use client";

import { useState } from "react";
import { Trophy } from "lucide-react";
import type { CohortLeaderboardEntry } from "@/lib/db";
import { terms } from "@/config/terminology";
import Avatar from "@/components/media/Avatar";

type ApiEnvelope<T> = { ok: true; data: T } | { ok: false; error?: { message?: string } };

async function jsonRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body = await response.json() as ApiEnvelope<T>;
  if (!body.ok) throw new Error(body.error?.message ?? "The request could not be completed.");
  return body.data;
}

export default function CohortLeaderboard({
  cohortId,
  initialEntries,
  canOptIn,
  initiallyOptedIn,
}: {
  cohortId: string;
  initialEntries: CohortLeaderboardEntry[];
  canOptIn: boolean;
  initiallyOptedIn: boolean;
}) {
  const [entries, setEntries] = useState(initialEntries);
  const [optedIn, setOptedIn] = useState(initiallyOptedIn);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  async function refresh() {
    const data = await jsonRequest<{ entries: CohortLeaderboardEntry[] }>(
      `/api/cohorts/${cohortId}/leaderboard`
    );
    setEntries(data.entries);
  }

  async function changePreference() {
    const next = !optedIn;
    setBusy(true); setError(""); setStatus("");
    try {
      const data = await jsonRequest<{ optedIn: boolean }>(
        `/api/cohorts/${cohortId}/leaderboard`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ optIn: next }),
        }
      );
      setOptedIn(data.optedIn);
      await refresh();
      setStatus(data.optedIn
        ? "You joined this private cohort leaderboard."
        : "You left the leaderboard. Your learning records are unchanged.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update your preference.");
    } finally {
      setBusy(false);
    }
  }

  return (
    /* 9 Oct: the leaf panel — points are EARNED. Hand-written with the
       SectionPanel classes rather than the component, because the heading's
       id (`cohort-leaderboard-heading`) is wired to aria-labelledby and must
       not change. */
    <section className="section-panel section-panel-success" aria-labelledby="cohort-leaderboard-heading" data-section-tone="success">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <span className="section-panel-icon" aria-hidden>
            <Trophy className="h-5 w-5" />
          </span>
          <div className="min-w-0">
          <p className="eyebrow">Private and optional</p>
          <h2 id="cohort-leaderboard-heading" className="section-panel-title mt-1">Cohort learning leaderboard</h2>
          <p className="mt-2 max-w-2xl text-sm text-foreground">
            {/*
              Trimmed from 224 characters. The scoring stays — a leaderboard
              that will not say how it scores is the kind people game or
              distrust — but "transparent" does not need announcing when the
              numbers follow it.
            */}
            Opt-in only. 100 points per class attended, 25 per attendance-backed certificate. Posts earn nothing, and there is no platform-wide rank.
          </p>
          </div>
        </div>
        {canOptIn && (
          <button type="button" className={optedIn ? "btn-secondary" : "btn-primary"} disabled={busy} onClick={() => void changePreference()}>
            {busy ? "Updating…" : optedIn ? "Leave leaderboard" : "Join leaderboard"}
          </button>
        )}
      </div>

      {(status || error) && (
        <p role={error ? "alert" : "status"} className={`mt-4 ${error ? "notice-error" : "notice-info"}`}>
          {error || status}
        </p>
      )}

      {entries.length === 0 ? (
        <div className="mt-5 rounded-xl border border-dashed border-success/40 bg-card p-5 text-sm text-foreground">
          Nobody has opted in yet. Attendance and certificates stay private unless a learner chooses to appear here.
        </div>
      ) : (
        <div className="mt-5 overflow-x-auto rounded-xl border border-border bg-card">
          <table className="min-w-full text-left text-sm">
            <caption className="sr-only">Opted-in learner ranking for this cohort</caption>
            <thead className="bg-success/10 text-xs font-semibold text-foreground">
              <tr>
                <th scope="col" className="px-4 py-3">Rank</th>
                <th scope="col" className="px-4 py-3">{terms.learner}</th>
                <th scope="col" className="px-4 py-3">Classes</th>
                <th scope="col" className="px-4 py-3">Certificates</th>
                <th scope="col" className="px-4 py-3">Points</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border bg-card">
              {entries.map((entry) => (
                <tr key={entry.userId} className={entry.isCurrentUser ? "bg-accent text-accent-foreground" : ""}>
                  <td className="px-4 py-3 font-bold">{entry.rank}</td>
                  <td className="px-4 py-3 font-semibold"><span className="flex items-center gap-2.5"><span aria-hidden="true" className="shrink-0"><Avatar name={entry.displayName ?? `Opted-in ${terms.learnerLower}`} userId={entry.userId} size="sm" /></span><span className="min-w-0 break-words">{entry.displayName ?? `Opted-in ${terms.learnerLower}`}{entry.isCurrentUser ? " (you)" : ""}</span></span></td>
                  <td className="px-4 py-3">{entry.attendedClasses}</td>
                  <td className="px-4 py-3">{entry.certificates}</td>
                  <td className="px-4 py-3 font-bold text-primary">{entry.points}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
