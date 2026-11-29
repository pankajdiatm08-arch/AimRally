"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, ShieldCheck } from "lucide-react";

import { terms } from "@/config/terminology";
import { openGatewayCheckout } from "@/components/payments/gatewayCheckout";
import { canOpenHandoff, handoffFromResponse } from "@/lib/payments/handoff";
import SandboxCheckoutSheet from "@/components/payments/SandboxCheckoutSheet";

/**
 * The pay half of checkout.
 *
 * ⚠️  THIS COMPONENT NEVER COMPUTES A PRICE. The amount is rendered by the
 *     server above it and re-derived server-side inside `startCheckout`.
 *     A price the browser can influence is a price an attacker can set.
 *
 * `dryRun` is not a detail to hide. When payments are in dry run the
 * button says so, because a tester who believes they have just paid will
 * report the absence of a bank debit as a bug.
 *
 * ⚠️  THE BROWSER NEVER MARKS AN ORDER PAID. `POST /api/payments/confirm`
 *     only verifies Razorpay's own signature on the handoff and logs an
 *     audit row — the signed webhook remains the sole source of truth for
 *     moving money state. That is why a successful payment here still
 *     lands on "Awaiting confirmation" rather than "Paid".
 */
export default function CheckoutButton({
  sessionId,
  sessionTitle,
  amountLabel,
}: {
  sessionId: string;
  sessionTitle: string;
  amountLabel: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState<"idle" | "starting" | "awaiting-bank">("idle");
  const [err, setErr] = useState("");
  const [dryRun, setDryRun] = useState(false);
  /**
   * The order the local sheet is standing over. Non-null only in dry run —
   * it is what tells the render to show `SandboxCheckoutSheet` instead of
   * waiting on a gateway modal that does not exist offline.
   */
  const [sandboxOrder, setSandboxOrder] = useState<{ orderId: string; amountPaise: number } | null>(null);

  /**
   * ⚠️  EVERY EXIT RESETS `busy`, VIA `handedOff` — TWO OF THEM DID NOT.
   *
   *     `if (!json.ok)` and `if (!publicKey)` both `return`ed after setting
   *     an error, and neither cleared `busy`. The button below is
   *     `disabled={busy}`, so the learner read "Could not start the
   *     payment" above a Pay button that was dead for the rest of the page's
   *     life. The one thing the message invites them to do — try again —
   *     was the one thing the UI had just made impossible.
   *
   *     A bare `finally` is the obvious fix and it is WRONG here: two exits
   *     legitimately keep `busy` set, because they have handed control to a
   *     payment sheet that owns the reset from its own callbacks. Hence the
   *     explicit flag rather than a blanket reset — and it is cleared again
   *     in `catch`, so a sheet that failed to OPEN still releases the button.
   */
  async function pay() {
    setBusy(true);
    setStage("starting");
    setErr("");
    let handedOff = false;
    try {
      const res = await fetch("/api/payments/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId }),
      });
      const json = await res.json();

      if (!json.ok) {
        setErr(json.error?.message ?? "Could not start the payment. Nothing has been charged.");
        return;
      }

      const { orderId, gatewayOrderId, amountPaise, publicKey } = json.data;
      // 285: which provider's sheet to open. A response without one is the
      // Razorpay sheet it always was.
      const handoff = handoffFromResponse(json.data);

      /**
       * ⚠️  DRY RUN NOW OPENS THE LOCAL SHEET INSTEAD OF SKIPPING TO /orders.
       *
       *     It used to redirect straight to `/orders` — honest, but it meant
       *     the three branches below (success, dismiss, failure) had **no UI
       *     coverage at all**, because offline there was no sheet to open.
       *     The four green payment journeys drive the API and the webhook;
       *     not one of them had ever opened a payment sheet.
       *
       *     `SandboxCheckoutSheet` has the same three exits as
       *     `openRazorpayCheckout`, so the surrounding code runs the SAME
       *     paths it runs against the real gateway. It asks for no
       *     credentials of any kind — see the note in that file.
       */
      if (json.data.dryRun) {
        setDryRun(true);
        setSandboxOrder({ orderId, amountPaise });
        setStage("awaiting-bank");
        // The sandbox sheet is now open and owns the reset, exactly as the
        // real gateway's three callbacks do.
        handedOff = true;
        return;
      }

      if (!canOpenHandoff(handoff)) {
        // "Nothing has been charged" stays — it is the only part a learner
        // staring at a stalled checkout actually needs. What went is "the
        // payment gateway is not configured yet", which reported our setup
        // state to a customer and reads as though they did something wrong.
        setErr("Payments are unavailable right now. Nothing has been charged.");
        return;
      }

      setStage("awaiting-bank");
      handedOff = true;
      await openGatewayCheckout({
        handoff,
        publicKey,
        amountPaise,
        gatewayOrderId,
        description: sessionTitle,
        onSuccess: async (result) => {
          // 285: only Razorpay's browser result is signed. Any other
          // provider's is "awaiting confirmation" — the webhook decides, and
          // the orders page shows what it decided.
          if (result.gateway !== "razorpay") {
            router.push("/orders");
            return;
          }
          const { paymentId, gatewayOrderId: confirmedGatewayOrderId, signature } = result;
          /**
           * ⚠️  THE BANK HAS ALREADY SAID YES BY THE TIME WE GET HERE.
           *
           *     This whole block used to be unguarded. A dropped connection
           *     on `/api/payments/confirm` — the likeliest moment for one,
           *     since the learner has just come back from a bank app or an
           *     OTP page and the radio may still be re-attaching — threw
           *     inside Razorpay's own handler. The outer `try` had already
           *     resolved, so nothing caught it: the sheet closed onto a
           *     spinner that never stopped, with no message at all, after
           *     the money moved.
           *
           *     The copy deliberately does NOT offer a retry and does NOT
           *     say nothing was charged. Both would be guesses about
           *     somebody's money, and the wrong guess here bills them
           *     twice. The webhook is authoritative and will settle this
           *     order with or without us; what the learner needs is to be
           *     told that, and told not to pay again.
           */
          try {
            const confirmRes = await fetch("/api/payments/confirm", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ orderId, gatewayOrderId: confirmedGatewayOrderId, paymentId, signature }),
            });
            const confirmJson = await confirmRes.json();
            if (!confirmJson.ok) {
              setErr(
                confirmJson.error?.message ??
                "Your bank confirmed the payment, but we could not verify the handoff. Check Your payments in a few minutes."
              );
              setBusy(false);
              setStage("idle");
              return;
            }
            router.push("/orders?justPaid=1");
          } catch {
            setErr(
              "Your payment went through, but we lost the connection while recording it. " +
              "We are still checking — open Your payments in a few minutes. Please do not pay again."
            );
            setBusy(false);
            setStage("idle");
          }
        },
        onDismiss: () => {
          // The learner closed the checkout themselves — not an error.
          setBusy(false);
          setStage("idle");
        },
        onFailure: (message) => {
          setErr(message);
          setBusy(false);
          setStage("idle");
        },
      });
    } catch {
      // Reached either because `/api/payments/checkout` was unreachable or
      // because the gateway script would not load. Neither can have taken
      // money: no sheet was ever opened. `handedOff` goes back to false so
      // the reset below runs even though we had optimistically set it.
      handedOff = false;
      setErr("Could not reach the server. Nothing has been charged.");
    } finally {
      if (!handedOff) {
        setBusy(false);
        setStage("idle");
      }
    }
  }

  /**
   * The local sheet's three exits, mapped onto exactly what the real
   * gateway's three exits do. Kept beside each other so a change to one is an
   * obvious prompt to check the other.
   */
  async function sandboxSucceed() {
    if (!sandboxOrder) return;
    setErr("");
    try {
      const res = await fetch("/api/dev/payments/simulate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: sandboxOrder.orderId, outcome: "captured" }),
      });
      const json = await res.json();
      if (!json.ok) {
        setErr(json.error?.message ?? "The simulated payment could not be recorded.");
        setSandboxOrder(null);
        setBusy(false);
        setStage("idle");
        return;
      }
      setSandboxOrder(null);
      router.push("/orders?justPaid=1");
    } catch {
      setErr("Could not reach the server. Nothing has been charged.");
      setSandboxOrder(null);
      setBusy(false);
      setStage("idle");
    }
  }

  function sandboxFail() {
    /**
     * Deliberately does NOT call the server. A failed payment at the real
     * gateway produces no captured webhook either — the order simply stays
     * unpaid — so recording anything here would invent behaviour the live
     * path does not have. The wording matches what the real `onFailure`
     * receives.
     */
    setSandboxOrder(null);
    setErr("Payment was not completed. Nothing has been charged.");
    setBusy(false);
    setStage("idle");
  }

  function sandboxDismiss() {
    // The learner closed the sheet themselves — not an error, exactly as the
    // real `modal.ondismiss` branch treats it.
    setSandboxOrder(null);
    setBusy(false);
    setStage("idle");
  }

  return (
    <div className="mt-5">
      {sandboxOrder && (
        <SandboxCheckoutSheet
          amountLabel={amountLabel}
          description={sessionTitle}
          busy={busy && stage !== "awaiting-bank"}
          onSuccess={() => void sandboxSucceed()}
          onFailure={sandboxFail}
          onDismiss={sandboxDismiss}
        />
      )}
      <button className="btn-primary w-full gap-2" onClick={pay} disabled={busy}>
        {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
        {stage === "starting" && "Starting…"}
        {stage === "awaiting-bank" && "Waiting for your bank…"}
        {stage === "idle" && `Pay ${amountLabel}`}
      </button>

      <p className="mt-2.5 flex items-center justify-center gap-1.5 text-center text-xs text-muted-foreground">
        <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-success" aria-hidden />
        {/* Protection first, as on the landing page and the payment sheet.
            284: true under both business models, so it names no custodian —
            "Held by a licensed payment provider" is false once the platform
            is the seller. */}
        {`Your ${terms.partnerLower} is paid after the class. If it does not go ahead, you get a full refund.`}
      </p>

      {dryRun && (
        <p role="status" className="mt-3 rounded-lg border border-urgent/30 bg-urgent/10 p-3 text-sm text-urgent">
          Test mode: the order was created, but no money moved.
        </p>
      )}
      {err && (
        <p role="alert" className="mt-3 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm font-semibold text-destructive">
          {err}
        </p>
      )}
    </div>
  );
}
