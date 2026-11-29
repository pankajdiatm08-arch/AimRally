"use client";
/**
 * One link awaiting review.
 *
 * The reviewer sees the full normalised URL as text and is NOT given a
 * clickable link to it. Making an unreviewed, mentor-supplied destination
 * one click away inside an admin session is the wrong default — if the
 * reviewer wants to open it, they can copy it deliberately.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";

type QueuedLink = {
  id: string;
  platform: string;
  url: string;
  hostname: string;
  createdAt: string;
  mentorId: string;
  mentorName: string | null;
  mentorVerifiedTitle: string | null;
};

export default function LinkReviewCard({ link }: { link: QueuedLink }) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function decide(decision: "approve" | "reject") {
    if (decision === "reject" && note.trim().length < 3) {
      setError("A rejection note is required — the mentor sees it.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/profile-links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ linkId: link.id, decision, note: note.trim() || undefined }),
      });
      const json = await res.json();
      if (!json.ok) {
        setError(json.error.message);
        return;
      }
      setDone(decision === "approve" ? "Approved" : "Rejected");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="card border border-success/30 bg-success/10 p-5 text-sm font-semibold text-success">
        {done}: {link.url}
      </div>
    );
  }

  return (
    <article className="card p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold capitalize">{link.platform}</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            <a href={`/mentors/${link.mentorId}`} className="underline hover:text-primary">
              {link.mentorName ?? "Unnamed mentor"}
            </a>
            {link.mentorVerifiedTitle && ` · ${link.mentorVerifiedTitle}`}
          </p>
        </div>
        <p className="text-xs text-muted-foreground">{new Date(link.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}</p>
      </header>

      <div className="mt-4">
        <p className="label">Destination</p>
        {/* Text, not an anchor. See the note at the top of this file. */}
        <p className="break-all rounded-xl border border-border bg-muted p-3 font-mono text-xs">
          {link.url}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">Hostname: {link.hostname}</p>
      </div>

      <div className="mt-4">
        <label className="label" htmlFor={`note-${link.id}`}>
          Reviewer note (required to reject, shown to the mentor)
        </label>
        <textarea
          id={`note-${link.id}`}
          className="input min-h-16"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={1000}
          placeholder="e.g. this profile does not appear to be yours"
        />
      </div>

      {error && (
        <p role="alert" className="mt-3 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm font-semibold text-destructive">
          {error}
        </p>
      )}

      <div className="mt-4 flex flex-wrap gap-3">
        <button type="button" className="btn-primary" disabled={busy} onClick={() => void decide("approve")}>
          Approve — shows publicly
        </button>
        <button type="button" className="btn-ghost" disabled={busy} onClick={() => void decide("reject")}>
          Reject
        </button>
      </div>
    </article>
  );
}
