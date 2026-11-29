"use client";
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  REFUNDING A LEARNER
 * ═══════════════════════════════════════════════════════════════════════
 *  One component for both initiators added in 157 — a partner refunding
 *  their own learner, and an institution refunding somebody on its roster.
 *  The only difference is which endpoint it posts to and one line of copy,
 *  so two components would be two places for the money rules to drift.
 *
 *  ⚠️  THE AMOUNT IS IN RUPEES ON SCREEN AND PAISE ON THE WIRE. Rule 1:
 *      money is integer paise, never a float. A rupee input is converted
 *      once, here, with `Math.round` — and the conversion is the only place
 *      a fraction can appear, so it is the only place that has to be right.
 *
 *  ⚠️  IT SAYS WHAT THIS DOES NOT DO. A partial refund does not settle the
 *      learner's policy claim — they can still request what the terms owe
 *      them, quoted against the remaining balance. Somebody refunding ₹200
 *      of ₹500 as a goodwill gesture should know they have not closed the
 *      matter, because the alternative is finding out from a complaint.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { brand } from "@/config/brand";

const MIN_REASON = 10;

export default function RefundLearner({
  orderId,
  learnerName,
  amountPaise,
  refundedPaise,
  as,
  cohortId,
}: {
  orderId: string;
  learnerName: string | null;
  /** What was paid, in paise. */
  amountPaise: number;
  /** Already refunded, in paise. */
  refundedPaise: number;
  /** Which authority the caller is acting under. */
  as: "mentor" | "institution";
  /** Required when acting as an institution — the cohort it is done under. */
  cohortId?: string;
}) {
  const router = useRouter();
  const remaining = Math.max(0, amountPaise - refundedPaise);

  const [open, setOpen] = useState(false);
  const [rupees, setRupees] = useState(String(Math.floor(remaining / 100)));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<number | null>(null);

  // Paise, once, here. See the note at the top.
  const paise = Math.round(Number(rupees.replace(/[^0-9.]/g, "")) * 100);
  const amountValid = Number.isInteger(paise) && paise > 0 && paise <= remaining;
  const reasonValid = reason.trim().length >= MIN_REASON;

  async function submit() {
    setBusy(true); setError("");
    try {
      const res = await fetch(
        as === "mentor" ? "/api/payments/refund/partner" : "/api/payments/refund/institution",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            orderId,
            amountPaise: paise,
            reason: reason.trim(),
            ...(as === "institution" ? { cohortId } : {}),
          }),
        }
      );
      const json = await res.json();
      if (json.ok) {
        setDone(paise);
        setOpen(false);
        setReason("");
        router.refresh();
      } else {
        setError(json.error?.message ?? "Could not start that refund.");
      }
    } catch {
      setError("Could not reach the server. Nothing has changed.");
    } finally {
      setBusy(false);
    }
  }

  if (remaining === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        Fully refunded — nothing left to return.
      </p>
    );
  }

  if (done !== null) {
    return (
      <p className="text-xs font-medium text-success">
        ₹{(done / 100).toLocaleString("en-IN")} refund started for{" "}
        {learnerName ?? "this learner"}. They will see it once the gateway confirms.
      </p>
    );
  }

  if (!open) {
    return (
      <button type="button" className="btn-ghost text-sm" onClick={() => setOpen(true)}>
        Refund {learnerName ?? "this learner"}
      </button>
    );
  }

  return (
    <div className="mt-2 rounded-xl border border-border p-4">
      <p className="text-sm font-bold">
        Refund {learnerName ?? "this learner"}
      </p>
      {/* Spaced items, not a "·" run (9 Oct capture review). */}
      <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
        <span>They paid ₹{(amountPaise / 100).toLocaleString("en-IN")}</span>
        {refundedPaise > 0 && <span>₹{(refundedPaise / 100).toLocaleString("en-IN")} already returned</span>}
        <span>Up to ₹{(remaining / 100).toLocaleString("en-IN")} can be refunded</span>
      </p>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor={`refund-amount-${orderId}`}>Amount (₹)</label>
          <input
            id={`refund-amount-${orderId}`}
            className="input"
            inputMode="decimal"
            value={rupees}
            onChange={(e) => setRupees(e.target.value)}
          />
          {!amountValid && rupees.trim() !== "" && (
            <p className="mt-1 text-xs text-destructive">
              Between ₹1 and ₹{(remaining / 100).toLocaleString("en-IN")}.
            </p>
          )}
        </div>
      </div>

      <div className="mt-3">
        <label className="label" htmlFor={`refund-reason-${orderId}`}>
          Why — {learnerName ?? "the learner"} reads this
        </label>
        <input
          id={`refund-reason-${orderId}`}
          className="input"
          value={reason}
          maxLength={1000}
          placeholder={as === "mentor"
            ? "Example: I had to cancel at short notice"
            : "Example: student withdrew from the programme"}
          onChange={(e) => setReason(e.target.value)}
        />
        {reason.length > 0 && !reasonValid && (
          <p className="mt-1 text-xs text-muted-foreground">
            At least {MIN_REASON} characters — enough to make sense to them later.
          </p>
        )}
      </div>

      {/* The thing people get wrong about a partial refund. */}
      {amountValid && paise < remaining && (
        <p className="notice-warning mt-3 text-xs">
          This does not settle the matter. {learnerName ?? "They"} can still claim whatever the
          refund terms owe on the remaining ₹{((remaining - paise) / 100).toLocaleString("en-IN")}.
        </p>
      )}

      {as === "mentor" && (
        <p className="mt-3 text-xs text-muted-foreground">
          This is your own choice, above whatever the terms require. It is recorded as coming
          from you, not from {brand.name}.
        </p>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="btn-primary text-sm"
          disabled={busy || !amountValid || !reasonValid}
          onClick={() => void submit()}
        >
          {busy ? "Starting…" : `Refund ₹${amountValid ? (paise / 100).toLocaleString("en-IN") : "—"}`}
        </button>
        <button type="button" className="btn-ghost text-sm" onClick={() => setOpen(false)} disabled={busy}>
          Cancel
        </button>
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      </div>
    </div>
  );
}
