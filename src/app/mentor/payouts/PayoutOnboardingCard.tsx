"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import type { PayoutOnboardingRequest } from "@/lib/db";

type Envelope<T> = { ok: true; data: T } | { ok: false; error?: { message?: string } };

/* What it means for them, not which team or vendor step it is at (9 Oct). */
const STATUS_COPY: Record<PayoutOnboardingRequest["status"], string> = {
  requested: "Your request is with our team.",
  awaiting_provider: "Our team has started your setup with the payment provider.",
  linked: "Your payout account is linked. The status above shows when money can be sent.",
  rejected: "Something in the request needs fixing before it can be linked.",
  cancelled: "This request was cancelled.",
};

/* The state in words, never the raw value ("awaiting provider"). */
const STATUS_LABEL: Record<PayoutOnboardingRequest["status"], string> = {
  requested: "Requested",
  awaiting_provider: "In progress",
  linked: "Linked",
  rejected: "Needs a fix",
  cancelled: "Cancelled",
};

export default function PayoutOnboardingCard({
  enabled,
  request,
  accountNeedsCorrection = false,
}: {
  enabled: boolean;
  request: PayoutOnboardingRequest | null;
  /** A linked payout account can later receive a provider KYC rejection. */
  accountNeedsCorrection?: boolean;
}) {
  const router = useRouter(); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(null);
    try {
      const data = new FormData(event.currentTarget);
      const response = await fetch("/api/mentor/payout-onboarding", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ note: String(data.get("note") ?? "").trim() || null }) });
      const body = await response.json().catch(() => null) as Envelope<unknown> | null;
      if (!response.ok || !body?.ok) {
        setError(body && !body.ok ? body.error?.message || "Could not request onboarding." : "Could not request onboarding.");
        return;
      }
      router.refresh();
    } catch {
      setError("Couldn’t send your request. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }
  // The reassurance is the point — a partner who cannot link an account
  // needs to know their money is still being counted. What went is "paused by
  // the release team" and "after the feature is enabled": our org chart and
  // our switchboard, reported to somebody waiting to get paid.
  // Full-strength ink on the neutral surface: "not available right now" is
  // information, and grey-on-grey made it read as a disabled control.
  if (!enabled) {
    return (
      <div className="money-held mt-4 text-sm text-foreground">
        Payout setup is not open yet. Your earnings are still recorded, and you can link an account when it opens.
      </div>
    );
  }
  const activeRequest = request?.status === "requested" || request?.status === "awaiting_provider";
  const canRetry = !activeRequest && (accountNeedsCorrection || request?.status === "rejected" || request?.status === "cancelled");

  if (request && !canRetry) {
    const tone = request.status === "rejected"
      ? "border-destructive/30 bg-destructive/10 text-destructive"
      : request.status === "linked"
        ? "border-success/30 bg-success/10 text-success"
        : "border-urgent/30 bg-urgent/10 text-urgent";
    return (
      <div className={`mt-4 rounded-xl border p-4 text-sm ${tone}`}>
        {/* Sentence case, and a word for the state rather than its value. */}
        <p className="font-bold">Setup: {STATUS_LABEL[request.status] ?? request.status}</p>
        <p className="mt-1">{STATUS_COPY[request.status]}</p>
        {request.operatorNote && (
          <p className="mt-3 rounded-lg border border-border bg-card p-3 text-foreground">{request.operatorNote}</p>
        )}
      </div>
    );
  }
  const retrying = canRetry;
  const correcting = accountNeedsCorrection || request?.status === "rejected";
  return (
    <form onSubmit={submit} className="mt-4 space-y-3">
      {request && retrying && (
        <div className={`rounded-xl border p-4 text-sm ${accountNeedsCorrection || request.status === "rejected" ? "border-destructive/30 bg-destructive/10 text-destructive" : "border-urgent/30 bg-urgent/10 text-urgent"}`}>
          <p className="font-bold">Previous setup: {accountNeedsCorrection ? "Needs a fix" : STATUS_LABEL[request.status] ?? request.status}</p>
          <p className="mt-1">{accountNeedsCorrection ? "The payment provider needs a correction before payouts can be released." : STATUS_COPY[request.status]}</p>
          {request.operatorNote && (
            <p className="mt-3 rounded-lg border border-border bg-card p-3 text-foreground">{request.operatorNote}</p>
          )}
        </div>
      )}
      <p className="notice-info">
        <strong>No bank form here.</strong> A licensed payment partner holds your bank details and confirms your verification. They never reach us.
      </p>
      <div>
        <label className="label" htmlFor="payout-onboarding-note">{correcting ? "What did you correct? (optional)" : retrying ? "Optional context for the new request" : "Optional context"}</label>
        <textarea
          id="payout-onboarding-note"
          name="note"
          className="input min-h-24"
          maxLength={500}
          placeholder={correcting
            ? "For example: I corrected the legal name mismatch. Do not include bank details, PAN, passwords, or OTPs."
            : "For example: the legal name on my bank account differs from my public profile name."}
        />
      </div>
      <button className="btn-primary" disabled={busy}>{busy ? "Sending…" : correcting ? "Request another review" : retrying ? "Request payout onboarding again" : "Request payout onboarding"}</button>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </form>
  );
}
