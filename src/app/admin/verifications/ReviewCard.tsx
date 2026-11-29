"use client";
/**
 * One submission, with everything a reviewer needs to decide and nothing
 * they should not see.
 *
 * The serving-government case is deliberately obstructive: the Approve
 * button stays disabled until the reviewer ticks an acknowledgement that
 * says what they are acknowledging. The database refuses the approval too,
 * so this is a courtesy, not the control.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";

type Submission = {
  id: string;
  claimedTitle: string;
  exam: string;
  stage: string;
  verticalKey: string;
  serviceStatus: string;
  createdAt: string;
  applicantName: string | null;
  applicantEmail: string | null;
  identityFlags: { id: string; kind: string; detail: string }[];
  requiresConductAcknowledgement: boolean;
  documentLinks: { kind: string; url: string }[];
};

const DOC_LABEL: Record<string, string> = {
  result: "Result document",
  government_id: "Government ID",
  sanction_letter: "Sanction letter",
  admit_card: "Exam admit card / hall ticket",
  work_proof: "Work proof",
  certificate: "Certificate",
  degree: "Degree / registration",
};

export default function ReviewCard({ submission }: { submission: Submission }) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const canApprove = !submission.requiresConductAcknowledgement || ack;

  async function decide(decision: "approve" | "reject") {
    if (decision === "reject" && note.trim().length < 3) {
      setError("A rejection note is required — the applicant sees it.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/verify/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          submissionId: submission.id,
          decision,
          note: note.trim() || undefined,
          conductAcknowledged: ack,
        }),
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
        {done}: {submission.claimedTitle}
      </div>
    );
  }

  return (
    <article className="card p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">{submission.claimedTitle}</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {submission.applicantName ?? "Unnamed"} · {submission.applicantEmail ?? "no email"} ·{" "}
            {submission.exam} {submission.stage} · {submission.verticalKey}
          </p>
        </div>
        <p className="text-xs text-muted-foreground">
          {new Date(submission.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}
        </p>
      </header>

      {submission.identityFlags.length > 0 && (
        <div className="mt-4 space-y-2">
          {submission.identityFlags.map((f) => (
            <p key={f.id} className="rounded-xl border border-urgent/30 bg-urgent/10 p-3 text-sm text-urgent">
              <strong>
                {f.kind === "document_reuse_other_person" ? "Duplicate document. " : "Reused document. "}
              </strong>
              {f.detail} Flagged for you, not auto-rejected — this happens innocently too.
            </p>
          ))}
        </div>
      )}

      {submission.requiresConductAcknowledgement && (
        <div className="mt-4 rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
          <p className="font-bold">Serving government employee — conduct rules apply.</p>
          <p className="mt-1">
            Service conduct rules generally restrict paid outside work without
            prior sanction. Check the sanction letter, or the applicant&rsquo;s
            written declaration, before approving.
          </p>
          <label className="mt-3 flex items-start gap-2 font-semibold">
            <input
              type="checkbox"
              checked={ack}
              onChange={(e) => setAck(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-destructive"
            />
            <span>
              I have checked the conduct-rule position for this applicant and
              accept this approval on that basis.
            </span>
          </label>
        </div>
      )}

      <div className="mt-4">
        <p className="label">Documents</p>
        <ul className="flex flex-wrap gap-2">
          {submission.documentLinks.map((d) => (
            <li key={d.kind}>
              {d.url ? (
                <a
                  href={d.url}
                  target="_blank"
                  rel="noreferrer"
                  className="btn-ghost px-3 py-1.5 text-xs"
                >
                  {DOC_LABEL[d.kind] ?? d.kind} ↗
                </a>
              ) : (
                <span className="text-xs text-destructive">
                  {DOC_LABEL[d.kind] ?? d.kind}: link unavailable
                </span>
              )}
            </li>
          ))}
        </ul>
        <p className="mt-1 text-xs text-muted-foreground">Links expire in five minutes.</p>
      </div>

      <div className="mt-4">
        <label className="label" htmlFor={`note-${submission.id}`}>
          Reviewer note (required to reject, shown to the applicant)
        </label>
        <textarea
          id={`note-${submission.id}`}
          className="input min-h-20"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={2000}
          placeholder="e.g. result document unreadable"
        />
      </div>

      {error && (
        <p role="alert" className="mt-3 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm font-semibold text-destructive">
          {error}
        </p>
      )}

      <div className="mt-4 flex flex-wrap gap-3">
        <button
          type="button"
          className="btn-primary"
          disabled={busy || !canApprove}
          onClick={() => void decide("approve")}
        >
          Approve — adds the mentor role
        </button>
        <button
          type="button"
          className="btn-ghost"
          disabled={busy}
          onClick={() => void decide("reject")}
        >
          Reject
        </button>
      </div>
      {!canApprove && (
        <p className="mt-2 text-xs font-medium text-destructive">
          Approval is blocked until the conduct-rule acknowledgement is ticked.
        </p>
      )}
    </article>
  );
}
