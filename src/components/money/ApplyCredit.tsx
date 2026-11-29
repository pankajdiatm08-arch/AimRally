"use client";
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  USING STORE CREDIT AT CHECKOUT
 * ═══════════════════════════════════════════════════════════════════════
 *  Without this, 159 is decoration: credit accumulates from refunds and
 *  cannot be spent. The whole economic argument for the credit rail — a
 *  refund that costs no gateway fee — only holds if the credit is usable.
 *
 *  ⚠️  OFFERED, NOT IMPOSED. The balance is applied only when somebody asks,
 *      and the default is off. Silently reducing a payment with a balance
 *      the learner had forgotten is the sort of helpfulness that reads as a
 *      billing error, and it spends something they may have been saving.
 *
 *  ⚠️  THE SERVER DECIDES THE AMOUNT, NOT THIS COMPONENT. `spend_credit`
 *      re-reads the balance inside its own lock and caps at the order value,
 *      so the number here is a suggestion. Two tabs each applying the same
 *      ₹300 is the classic double-spend, and it is prevented there — not by
 *      this field being well behaved.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { rupees } from "@/lib/format/money";

export default function ApplyCredit({
  orderId,
  balancePaise,
  orderAmountPaise,
}: {
  /** Null until an order exists — the button below creates it. */
  orderId: string | null;
  balancePaise: number;
  orderAmountPaise: number;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [applied, setApplied] = useState(0);

  // Never more than the order is worth: offering ₹500 against a ₹200 class
  // invites a refusal the learner cannot understand.
  const usable = Math.min(balancePaise, orderAmountPaise);
  if (usable <= 0) return null;

  async function apply() {
    if (!orderId) return;
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/payments/credit/spend", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId, amountPaise: usable }),
      });
      const json = await res.json();
      if (json.ok) {
        setApplied(json.data.spentPaise);
        router.refresh();
      } else {
        setError(json.error?.message ?? "Could not apply your credit.");
      }
    } catch {
      setError("Could not reach the server. Nothing has changed.");
    } finally {
      setBusy(false);
    }
  }

  if (applied > 0) {
    const remaining = Math.max(0, orderAmountPaise - applied);
    return (
      <div className="mt-4 rounded-xl border border-success/30 bg-success/10 p-4 text-sm">
        <p className="font-bold text-success">{rupees(applied)} of your credit applied.</p>
        <p className="mt-1 text-muted-foreground">
          {remaining === 0
            ? "Nothing left to pay — take your seat below."
            : `${rupees(remaining)} left to pay.`}
        </p>
      </div>
    );
  }

  return (
    <div className="mt-4 rounded-xl border border-border p-4">
      <p className="text-sm font-bold">You have {rupees(balancePaise)} in credit</p>
      <p className="mt-1 text-xs text-muted-foreground">
        {usable < balancePaise
          ? `Up to ${rupees(usable)} of it can go towards this class.`
          : "It can go towards this class, and the rest is paid by card."}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="btn-ghost text-sm"
          disabled={busy || !orderId}
          onClick={() => void apply()}
        >
          {busy ? "Applying…" : `Use ${rupees(usable)}`}
        </button>
        {!orderId && (
          <span className="text-xs text-muted-foreground">
            Available once you start the payment.
          </span>
        )}
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      </div>
    </div>
  );
}
