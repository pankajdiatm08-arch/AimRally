"use client";
/**
 * One reported review, with everything a safety admin needs to decide and
 * nothing about who reported it.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { ReviewReportDetail } from "@/lib/db";

const REASON_LABEL: Record<string, string> = {
  inaccurate: "Inaccurate",
  abusive: "Abusive or harassing",
  off_topic: "Off-topic",
  not_a_review: "Not actually a review",
  personal_data: "Contains personal data",
};

export default function ReviewReportCard({ report }: { report: ReviewReportDetail }) {
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function decide(hide: boolean) {
    if (reason.trim().length < 3) {
      setError("A reason is required — it is recorded either way.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/reviews", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ratingId: report.ratingId, hide, reason: reason.trim() }),
      });
      const json = await res.json();
      if (!json.ok) {
        setError(json.error.message);
        return;
      }
      setDone(hide ? "Hidden" : "Dismissed");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="card border border-success/30 bg-success/10 p-5 text-sm font-semibold text-success">
        {done}: the report on this review.
      </div>
    );
  }

  return (
    <article className="card p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold">
            Reported — {REASON_LABEL[report.reason] ?? report.reason}
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {report.mentorName ?? "A mentor"}&rsquo;s review
            {report.reviewStars !== null &&
              ` · ${report.reviewStars} star${report.reviewStars === 1 ? "" : "s"}`}
          </p>
        </div>
        <p className="text-xs text-muted-foreground">{new Date(report.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}</p>
      </header>

      {report.alreadyHidden && (
        <p className="mt-3 rounded-xl border border-border bg-muted p-3 text-xs text-muted-foreground">
          Already hidden from an earlier decision. Dismissing this report
          leaves it hidden — it only clears the report itself.
        </p>
      )}

      <div className="mt-4">
        <p className="label">The review</p>
        <p className="rounded-xl border border-border bg-card p-3 text-sm leading-relaxed">
          {report.reviewText ?? <span className="text-muted-foreground">No text — a star rating only.</span>}
        </p>
      </div>

      {report.detail && (
        <div className="mt-3">
          <p className="label">What the reporter added</p>
          <p className="text-sm">{report.detail}</p>
        </div>
      )}

      <p className="mt-3 text-xs text-muted-foreground">
        Who reported this is not shown. Retaliation is the risk that protects
        against.
      </p>

      <div className="mt-4">
        <label className="label" htmlFor={`reason-${report.id}`}>
          Your reason (required, recorded either way)
        </label>
        <textarea
          id={`reason-${report.id}`}
          className="input min-h-16"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={500}
          placeholder="e.g. contains the learner's phone number"
        />
      </div>

      {error && (
        <p role="alert" className="mt-3 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm font-semibold text-destructive">
          {error}
        </p>
      )}

      <div className="mt-4 flex flex-wrap gap-3">
        <button type="button" className="btn-primary" disabled={busy} onClick={() => void decide(true)}>
          Hide review
        </button>
        <button type="button" className="btn-ghost" disabled={busy} onClick={() => void decide(false)}>
          Dismiss report
        </button>
      </div>
    </article>
  );
}
