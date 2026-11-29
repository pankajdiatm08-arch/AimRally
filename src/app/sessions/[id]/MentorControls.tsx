"use client";
import { terms } from "@/config/terminology";
/**
 * The mentor's side of delivery: mark who turned up, then complete.
 *
 * Attendance is deliberately the mentor's job and nobody else's — it gates
 * the right to review, so a learner who could mark themselves present could
 * manufacture a rating.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";

type Attendee = { userId: string; name: string; attended: boolean };

export default function MentorControls({
  sessionId, status, startsInFuture, roster,
}: {
  sessionId: string;
  status: string;
  startsInFuture: boolean;
  roster: Attendee[];
}) {
  const router = useRouter();
  const [present, setPresent] = useState<Set<string>>(
    new Set(roster.filter((r) => r.attended).map((r) => r.userId))
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const done = status === "completed";

  function toggle(userId: string) {
    setPresent((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId); else next.add(userId);
      return next;
    });
    setSaved(false);
  }

  function setEveryonePresent() {
    setPresent(new Set(roster.map((attendee) => attendee.userId)));
    setSaved(false);
  }

  function clearAttendance() {
    setPresent(new Set());
    setSaved(false);
  }

  async function saveAttendance() {
    setBusy(true); setError(null);
    try {
      const res = await fetch(`/api/sessions/${sessionId}/attendance`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          present: [...present],
          absent: roster.map((r) => r.userId).filter((id) => !present.has(id)),
        }),
      });
      const json = await res.json();
      if (!json.ok) { setError(json.error.message); return; }
      setSaved(true);
      router.refresh();
    } finally { setBusy(false); }
  }

  async function complete() {
    setBusy(true); setError(null);
    try {
      const res = await fetch(`/api/sessions/${sessionId}/complete`, { method: "POST" });
      const json = await res.json();
      if (!json.ok) { setError(json.error.message); return; }
      router.refresh();
    } finally { setBusy(false); }
  }

  return (
    <section id="attendance" tabIndex={-1} aria-labelledby="attendance-heading" className="card mt-6 scroll-mt-6 p-5">
      <p className="eyebrow">{terms.partner} controls</p>
      <h2 id="attendance-heading" className="mt-1 font-bold">Attendance</h2>

      {roster.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">Nobody has joined yet.</p>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <p aria-live="polite" className="text-sm font-semibold">
              {present.size} of {roster.length} marked present
            </p>
            {!done && (
              <div className="flex flex-wrap gap-2" aria-label="Attendance bulk actions">
                <button type="button" className="btn-ghost text-sm" disabled={busy || present.size === roster.length} onClick={setEveryonePresent}>
                  Select all present
                </button>
                <button type="button" className="btn-ghost text-sm" disabled={busy || present.size === 0} onClick={clearAttendance}>
                  Clear selection
                </button>
              </div>
            )}
          </div>
          <ul className="mt-3 space-y-2">
            {roster.map((r) => (
              <li key={r.userId}>
                <label className="flex items-center gap-3 text-sm">
                  <input type="checkbox" checked={present.has(r.userId)} disabled={done || busy}
                    onChange={() => toggle(r.userId)} className="h-4 w-4 accent-brand" />
                  <span className="font-semibold">{r.name}</span>
                  {r.attended && <span className="text-xs text-success">recorded present</span>}
                </label>
              </li>
            ))}
          </ul>
        </>
      )}

      {!done && roster.length > 0 && (
        <button type="button" className="btn-ghost mt-4" disabled={busy} onClick={() => void saveAttendance()}>
          {busy ? "Saving…" : "Save attendance"}
        </button>
      )}
      {saved && <p aria-live="polite" className="mt-2 text-xs font-medium text-success">Attendance saved.</p>}

      <hr className="my-5 border-border" />

      {done ? (
        <p className="text-sm font-semibold text-success">
          Completed. It counts toward your classes delivered and learners
          taught, and attendees can now review it.
        </p>
      ) : (
        <>
          <button type="button" className="btn-primary" disabled={busy || startsInFuture}
            onClick={() => void complete()}>
            {busy ? "Working…" : "Mark class complete"}
          </button>
          {startsInFuture && (
            <p className="mt-2 text-xs text-muted-foreground">
              You can complete this once the scheduled start time has passed.
            </p>
          )}
          <p className="mt-2 text-xs text-muted-foreground">
            Mark attendance first — only learners recorded present can leave
            a review.
          </p>
        </>
      )}

      {error && (
        <p role="alert" className="mt-3 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm font-semibold text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
