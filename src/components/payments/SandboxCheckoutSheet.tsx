"use client";

import { useEffect, useRef } from "react";
import { Loader2, ShieldCheck } from "lucide-react";
import { brand } from "@/config/brand";

/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  THE LOCAL PAYMENT SHEET. Stands where Razorpay's modal stands.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ⚠️  IT ASKS FOR NOTHING, AND THAT IS DELIBERATE.
 *
 *     No card number, no UPI id, no bank chooser — not even a disabled or
 *     obviously-fake one. A form that LOOKS like it takes payment credentials
 *     teaches people to type them into our pages, and a screenshot of it in a
 *     deck teaches everyone else. The real sheet is the aggregator's, on the
 *     aggregator's domain, and that is a regulatory position (rule 10) as
 *     much as a design one.
 *
 *     What this reproduces is the SHAPE of the moment — a modal over the page,
 *     the amount, who is holding the money, and the three ways out — because
 *     that is what the surrounding UI has to handle correctly.
 *
 * ⚠️  IT IS LABELLED AS A SIMULATION IN THE MOST PROMINENT PLACE.
 *
 *     A tester who believes they have paid will report the absent bank debit
 *     as a bug. Worse, a stakeholder shown this in a demo may believe
 *     payments are live. The banner is not decoration.
 *
 * The three exits mirror `openRazorpayCheckout` exactly — `onSuccess`,
 * `onDismiss`, `onFailure` — so `CheckoutButton` runs the SAME branches it
 * runs against the real gateway. A stand-in with a different shape would
 * leave those branches as untested as they were before.
 */
export default function SandboxCheckoutSheet({
  amountLabel,
  description,
  busy,
  onSuccess,
  onFailure,
  onDismiss,
  assurance,
}: {
  amountLabel: string;
  description: string;
  busy: boolean;
  onSuccess: () => void;
  onFailure: () => void;
  onDismiss: () => void;
  /** Product-specific consumer fact; class checkout retains the default. */
  assurance?: string;
}) {
  const panel = useRef<HTMLDivElement>(null);

  /**
   * Escape closes it, exactly as the real modal does — and a dialog you
   * cannot dismiss with the keyboard is a dialog some people cannot dismiss
   * at all. Accessibility is a requirement here, not polish.
   */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onDismiss();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [busy, onDismiss]);

  // Move focus into the dialog on open, so a screen reader lands here rather
  // than continuing to read the page behind it.
  useEffect(() => {
    panel.current?.focus();
  }, []);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
      // Clicking the backdrop dismisses, like the real sheet. The guard stops
      // a click that started inside the panel from closing it.
      onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onDismiss(); }}
    >
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="sandbox-pay-title"
        className="w-full max-w-md rounded-t-2xl bg-card p-5 shadow-2xl outline-none sm:rounded-2xl"
      >
        <p className="rounded-lg border border-urgent/30 bg-urgent/10 px-3 py-2 text-xs font-medium text-urgent">
          SIMULATED PAYMENT — no money moves and no bank is contacted.
        </p>

        <h2 id="sandbox-pay-title" className="mt-4 text-lg font-bold">
          {brand.name}
        </h2>
        <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>

        <p className="mt-4 text-3xl font-bold tabular-nums">{amountLabel}</p>

        <p className="mt-3 flex items-start gap-1.5 text-xs text-muted-foreground">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden />
          {/* Protection first. It used to end "— never by us", which answers a
              question nobody asked and raises one: then who are you? */}
          <span>
            {/* 284: true under both business models — no custodian named. */}
            {assurance ?? (
              <>
                If the class does not go ahead, you get a full refund. On the live
                gateway our payment partner&rsquo;s own sheet opens here, and your
                card or UPI details go only to it.
              </>
            )}
          </span>
        </p>

        <div className="mt-5 space-y-2">
          <button
            type="button"
            className="btn-primary w-full gap-2"
            disabled={busy}
            onClick={onSuccess}
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            {busy ? "Confirming…" : "Simulate a successful payment"}
          </button>
          <button
            type="button"
            className="btn-ghost w-full"
            disabled={busy}
            onClick={onFailure}
          >
            Simulate a failed payment
          </button>
          <button
            type="button"
            className="btn-ghost w-full text-sm"
            disabled={busy}
            onClick={onDismiss}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
