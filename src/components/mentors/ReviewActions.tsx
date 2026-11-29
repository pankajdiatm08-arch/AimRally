"use client";
/**
 * F32 — report a review, or (mentor-only) post the one reply it ever gets.
 *
 * Two independent, collapsible controls rather than a modal: most viewers
 * use neither, and a page that ships two hidden forms per review is cheaper
 * than a dialog stack. Signed-out visitors see neither control at all,
 * matching FollowButton — a control that only bounces you to sign-in is
 * worse than no control.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import SheetSelect from "@/components/ui/SheetSelect";

type ReportReason = "inaccurate" | "abusive" | "off_topic" | "not_a_review" | "personal_data";

const REASONS: { value: ReportReason; label: string }[] = [
  { value: "inaccurate", label: "Inaccurate" },
  { value: "abusive", label: "Abusive or harassing" },
  { value: "off_topic", label: "Off-topic" },
  { value: "not_a_review", label: "Not actually a review" },
  { value: "personal_data", label: "Contains personal data" },
];

export default function ReviewActions({
  ratingId,
  showReplyForm,
  showReport,
}: {
  ratingId: string;
  /** The viewer is this profile's mentor, and no reply exists yet. */
  showReplyForm: boolean;
  /** The viewer is signed in. Whether they wrote this review is the API's call, not ours. */
  showReport: boolean;
}) {
  const router = useRouter();

  const [replying, setReplying] = useState(false);
  const [reply, setReply] = useState("");
  const [replyBusy, setReplyBusy] = useState(false);
  const [replyErr, setReplyErr] = useState("");
  const [replySent, setReplySent] = useState(false);

  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState<ReportReason>("inaccurate");
  const [detail, setDetail] = useState("");
  const [reportBusy, setReportBusy] = useState(false);
  const [reportErr, setReportErr] = useState("");
  const [reportSent, setReportSent] = useState(false);

  async function submitReply() {
    if (reply.trim().length === 0) {
      setReplyErr("Write a reply first.");
      return;
    }
    setReplyBusy(true);
    setReplyErr("");
    try {
      const res = await fetch("/api/reviews/reply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ratingId, reply: reply.trim() }),
      });
      const json = await res.json();
      if (!json.ok) {
        setReplyErr(json.error?.message ?? "Could not post that.");
        return;
      }
      setReplySent(true);
      setReplying(false);
      // The reply text itself renders server-side — refresh to pick it up.
      router.refresh();
    } catch {
      setReplyErr("Could not reach the server.");
    } finally {
      setReplyBusy(false);
    }
  }

  async function submitReport() {
    setReportBusy(true);
    setReportErr("");
    try {
      const res = await fetch("/api/reviews/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ratingId, reason, detail: detail.trim() || undefined }),
      });
      const json = await res.json();
      if (!json.ok) {
        setReportErr(
          json.error?.code === "CONFLICT"
            ? "You wrote this review, so you can't report it. Contact support if it needs to come down."
            : json.error?.message ?? "Could not send that."
        );
        return;
      }
      setReportSent(true);
      setReporting(false);
    } catch {
      setReportErr("Could not reach the server.");
    } finally {
      setReportBusy(false);
    }
  }

  if (!showReplyForm && !showReport) return null;

  return (
    <div className="mt-3 text-xs">
      {showReplyForm && !replySent && (
        <div className="mb-2">
          {replying ? (
            <div>
              <label className="label" htmlFor={`reply-${ratingId}`}>
                Your reply — visible to everyone, and one-time
              </label>
              <textarea
                id={`reply-${ratingId}`}
                className="input min-h-16 text-sm"
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                maxLength={2000}
              />
              {replyErr && <p role="alert" className="mt-1 text-destructive">{replyErr}</p>}
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  className="btn-primary text-xs"
                  disabled={replyBusy}
                  onClick={() => void submitReply()}
                >
                  {replyBusy ? "Posting…" : "Post reply"}
                </button>
                <button type="button" className="btn-ghost text-xs" onClick={() => setReplying(false)}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button type="button" className="btn-ghost text-xs" onClick={() => setReplying(true)}>
              Reply
            </button>
          )}
        </div>
      )}
      {replySent && <p className="mb-2 font-semibold text-success">Reply posted.</p>}

      {showReport && !reportSent && (
        reporting ? (
          <div className="border-t border-border pt-3">
            <label className="label" htmlFor={`reason-${ratingId}`}>Why are you reporting this?</label>
            <SheetSelect
              id={`reason-${ratingId}`}
              label="Why are you reporting this?"
              className="text-sm"
              value={reason}
              onValueChange={(next) => setReason(next as ReportReason)}
              groups={[{ options: REASONS }]}
            />
            <label className="sr-only" htmlFor={`report-detail-${ratingId}`}>
              Report detail (optional)
            </label>
            <textarea
              id={`report-detail-${ratingId}`}
              className="input mt-2 min-h-12 text-sm"
              placeholder="Add detail (optional)"
              value={detail}
              onChange={(e) => setDetail(e.target.value)}
              maxLength={2000}
            />
            {reportErr && <p role="alert" className="mt-1 text-destructive">{reportErr}</p>}
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                className="btn-primary text-xs"
                disabled={reportBusy}
                onClick={() => void submitReport()}
              >
                {reportBusy ? "Sending…" : "Submit report"}
              </button>
              <button type="button" className="btn-ghost text-xs" onClick={() => setReporting(false)}>
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button type="button" className="btn-ghost text-xs" onClick={() => setReporting(true)}>
            Report this review
          </button>
        )
      )}
      {reportSent && (
        <p className="font-semibold text-muted-foreground">
          Reported. An admin who never sees your name will look at it.
        </p>
      )}
    </div>
  );
}
