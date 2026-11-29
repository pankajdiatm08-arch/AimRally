"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Loader2 } from "lucide-react";
import { rupees } from "@/lib/format/money";
import type { RecordingDownloadOfferState } from "@/lib/db";

function toPaise(raw: string): number | null | "invalid" {
  const value = raw.trim();
  if (!value) return null;
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) return "invalid";
  const whole = Number(match[1]);
  const fraction = (match[2] ?? "").padEnd(2, "0");
  const paise = whole * 100 + Number(fraction || "0");
  return Number.isSafeInteger(paise) && paise >= 100 && paise <= 5_000_000
    ? paise
    : "invalid";
}

const STATUS_COPY: Record<Exclude<RecordingDownloadOfferState["status"], null>, string> = {
  draft: "Not submitted yet.",
  submitted: "Sent for admin review. It is not available to learners yet.",
  approved: "Approved. Eligible attendees can now buy a personal offline copy.",
  paused: "Paused. New downloads are not being offered.",
  removed: "Removed from sale.",
};

/**
 * The mentor can attest that they have the rights to distribute their own
 * uploaded MP4 and suggest a price. An administrator, not this form, decides
 * whether the offer is actually published.
 */
export default function RecordingDownloadOfferPanel({ recordingId }: { recordingId: string }) {
  const [offer, setOffer] = useState<RecordingDownloadOfferState | null>(null);
  const [price, setPrice] = useState("");
  const [rightsConfirmed, setRightsConfirmed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refreshOffer = useCallback(async () => {
    try {
      const response = await fetch(`/api/recordings/${recordingId}/download/offer`, { cache: "no-store" });
      const json = await response.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Could not check the offline-copy offer.");
      const next = json.data as RecordingDownloadOfferState;
      setOffer(next);
      if (next.suggestedPricePaise != null) {
        setPrice(String(next.suggestedPricePaise / 100));
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not check the offline-copy offer.");
    } finally {
      setLoading(false);
    }
  }, [recordingId]);

  useEffect(() => {
    void refreshOffer();
  }, [refreshOffer]);

  async function submit() {
    const suggestedPricePaise = toPaise(price);
    if (suggestedPricePaise === "invalid") {
      setError("Enter a price from ₹1 to ₹50,000, with no more than two decimal places.");
      return;
    }
    if (!rightsConfirmed) {
      setError("Confirm that you have the right to distribute this recording first.");
      return;
    }

    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/recordings/${recordingId}/download/offer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ suggestedPricePaise, rightsConfirmed: true }),
      });
      const json = await response.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Could not send the offer for review.");
      // The write reply intentionally contains only an id and status. Fetch
      // the safe projection again instead of treating it as a complete offer
      // and accidentally hiding this panel after a successful submission.
      await refreshOffer();
      setNotice("Sent for admin review. Learners cannot buy it until it is approved.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not send the offer for review.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return <p className="mt-4 border-t border-border pt-4 text-sm text-muted-foreground">Checking offline-copy settings…</p>;
  }

  // A server-side flag or right check can change after the page rendered.
  // Keep the manager screen quiet rather than presenting a broken form.
  if (!offer?.enabled || !offer.mentorOffer) return null;

  const status = offer.status;
  const needsSubmission = status == null || status === "draft" || status === "removed" || status === "paused";

  return (
    <section className="mt-5 border-t border-border pt-4" aria-labelledby={`offline-copy-${recordingId}`}>
      <h3 id={`offline-copy-${recordingId}`} className="font-semibold">Personal offline copies</h3>
      <p className="mt-1 text-sm text-muted-foreground">
        Offer this uploaded recording as a personal study copy. Streaming for attendees stays unchanged.
      </p>

      {status && (
        <p className={status === "approved" ? "notice-success mt-3" : "notice-info mt-3"}>
          {status === "approved" && <CheckCircle2 className="mr-1 inline h-4 w-4" aria-hidden />}
          {STATUS_COPY[status]}
          {offer.pricePaise != null && ` Price: ${rupees(offer.pricePaise)}.`}
        </p>
      )}
      {offer.reviewReason && (
        <p className="mt-2 text-sm text-muted-foreground">Admin note: {offer.reviewReason}</p>
      )}

      {needsSubmission && (
        <div className="mt-4 rounded-xl border border-border bg-muted/20 p-4">
          <label className="label" htmlFor={`recording-download-price-${recordingId}`}>
            Price in rupees (optional)
          </label>
          <input
            id={`recording-download-price-${recordingId}`}
            className="input mt-1"
            inputMode="decimal"
            maxLength={10}
            placeholder="99"
            value={price}
            onChange={(event) => setPrice(event.target.value)}
          />
          <p className="mt-1 text-xs text-muted-foreground">
            Leave blank to let the admin set the price during review.
          </p>
          <label className="mt-4 flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={rightsConfirmed}
              onChange={(event) => setRightsConfirmed(event.target.checked)}
            />
            <span>
              I have the right to distribute this recording and its included material as a personal offline copy.
            </span>
          </label>
          <button type="button" className="btn-ghost mt-4 inline-flex items-center gap-2" disabled={busy} onClick={() => void submit()}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            {busy ? "Sending…" : "Send for review"}
          </button>
        </div>
      )}

      {notice && <p role="status" className="notice-info mt-3">{notice}</p>}
      {error && <p role="alert" className="notice-error mt-3">{error}</p>}
    </section>
  );
}
