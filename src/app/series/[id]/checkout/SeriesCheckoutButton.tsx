"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { openGatewayCheckout } from "@/components/payments/gatewayCheckout";
import { canOpenHandoff, handoffFromResponse, type CheckoutHandoff } from "@/lib/payments/handoff";
import { seriesStopMessage, type SeriesOutcome } from "@/lib/payments/seriesOutcomeMessage";
import FormError from "@/components/common/FormError";

/**
 * The pay half of series checkout.
 *
 * ⚠️  THIS USED TO CREATE N UNPAID ORDERS AND THEN SAY SO.
 *
 *     Verbatim, as the last line of a successful response:
 *
 *       "The payment gateway handoff is not wired yet. Your orders are
 *        created and unpaid — see Your payments."
 *
 *     The learner clicked Pay, N orders appeared against their name, no
 *     payment sheet ever opened, and the product told them the feature does
 *     not work. Honest, and the worst possible outcome: the orders were real,
 *     they occupied seats, and nothing said what to do next.
 *
 *     The handoff was never missing from the service — `startSeriesCheckout`
 *     created a genuine gateway order per occurrence all along. It returned
 *     only ids, so this component had nothing to open a sheet WITH. It now
 *     returns `publicKey` and a per-order amount, and this pays.
 *
 * ⚠️  ONE SHEET PER CLASS, IN SEQUENCE, AND THAT IS A DELIBERATE TRADE.
 *
 *     A series is N orders behind one click, because each class is released
 *     to the partner separately after it runs — which is what protects the
 *     learner, and is why there is no single combined order to pay for. A
 *     gateway sheet pays exactly one order, so N classes means N sheets.
 *
 *     The alternative — one combined charge — would mean holding the whole
 *     series' money against a single order and inventing our own split at
 *     release time. Rule 10 says the licensed aggregator holds and splits
 *     funds, so that is not available to us.
 *
 *     So the cost is paid where it is visible and recoverable: progress is
 *     stated ("class 2 of 4"), and abandoning halfway leaves exactly the
 *     classes already paid for, named. That is a worse checkout than one
 *     click and a far better product than a dead end.
 */
type SeriesOrder = {
  sessionId: string;
  orderId: string;
  gatewayOrderId: string;
  amountPaise: number;
  title: string;
  alreadyPaid: boolean;
  /** 285: which provider's sheet opens this order. Absent is Razorpay. */
  handoff?: CheckoutHandoff;
};

export default function SeriesCheckoutButton({
  seriesId,
  amountLabel,
  count,
}: {
  seriesId: string;
  amountLabel: string;
  count: number;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [dryRun, setDryRun] = useState(false);
  /** Which class is being paid for, 1-based, and how many are payable. */
  const [progress, setProgress] = useState<{ at: number; of: number } | null>(null);
  /** Titles actually paid for in this run, so a partial stop can be truthful. */
  const [paid, setPaid] = useState<string[]>([]);

  /**
   * Pay one order and wait for its outcome.
   *
   * Resolves `"paid"`, `"dismissed"` or a message. It never rejects: a
   * rejection mid-sequence would lose the record of everything already paid,
   * which is the one thing the learner must be told accurately.
   *
   * ⚠️  "IT NEVER REJECTS" WAS TRUE AND MISLEADING — IT ALSO NEVER RESOLVED.
   *
   *     `void openRazorpayCheckout(...)` DISCARDED the promise. When the
   *     gateway script failed to load, the rejection went nowhere, none of
   *     the three callbacks ever fired, and `resolve` was never called — so
   *     `await payOne(...)` in the loop below waited forever. `busy` stayed
   *     true, the progress counter froze at "1 of N", and the `finally` that
   *     would have released the button never ran because the await never
   *     settled. A hang is worse than a rejection: a rejection at least
   *     reaches a `catch`.
   *
   *     `moneyMayHaveMoved` exists because the caller must be able to tell
   *     "this definitely did not charge" from "this might have". Both were
   *     previously just `{ error }`, and the copy below guessed.
   */
  function payOne(
    publicKey: string | null,
    order: SeriesOrder,
  ): Promise<"paid" | SeriesOutcome> {
    return new Promise((resolve) => {
      openGatewayCheckout({
        // 285: per order — a Cashfree session is per order. Absent is Razorpay.
        handoff: handoffFromResponse({ handoff: order.handoff, publicKey, gatewayOrderId: order.gatewayOrderId }),
        publicKey,
        amountPaise: order.amountPaise,
        gatewayOrderId: order.gatewayOrderId,
        description: order.title,
        onSuccess: async (result) => {
          // Only Razorpay's browser result is signed. Any other provider's is
          // "awaiting confirmation"; the webhook settles it.
          if (result.gateway !== "razorpay") {
            resolve("paid");
            return;
          }
          const { paymentId, gatewayOrderId, signature } = result;
          try {
            const res = await fetch("/api/payments/confirm", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ orderId: order.orderId, gatewayOrderId, paymentId, signature }),
            });
            const json = await res.json();
            if (!json.ok) {
              resolve({
                error: json.error?.message
                  ?? "Your bank confirmed the payment, but we could not verify the handoff. Check Your payments in a few minutes.",
              });
              return;
            }
            resolve("paid");
          } catch {
            // The money may well have moved. Never say it did not.
            resolve({
              error: "Your payment went through, but we lost the connection while recording it.",
              moneyMayHaveMoved: true,
            });
          }
        },
        onDismiss: () => resolve("dismissed"),
        onFailure: (message) => resolve({ error: message }),
      }).catch(() => {
        // The sheet never opened, so nothing was charged for THIS class.
        // Resolving rather than leaving the promise pending is the whole
        // point: the loop can then stop cleanly and report what is paid.
        resolve({ error: "The payment screen could not be opened." });
      });
    });
  }

  async function pay() {
    setBusy(true);
    setErr("");
    setPaid([]);
    setProgress(null);
    try {
      const res = await fetch(`/api/series/${seriesId}/checkout`, { method: "POST" });
      const json = await res.json();

      if (!json.ok) {
        setErr(
          `${json.error?.message ?? "Could not start the payment."} Some classes in ` +
          "this series may already be booked — check Your payments before retrying."
        );
        return;
      }

      const { publicKey, orders, dryRun: isDryRun } = json.data as {
        publicKey: string | null; orders: SeriesOrder[]; dryRun: boolean;
      };

      /**
       * Dry run has no gateway to open. Kept as a redirect rather than the
       * single-class sandbox sheet: that sheet stands over ONE order, and
       * standing it over a sequence would be new offline-only UI whose
       * behaviour no real payment ever exercises.
       */
      if (isDryRun) {
        setDryRun(true);
        router.push("/orders");
        return;
      }

      const payable = orders.filter((o) => !o.alreadyPaid);
      if (payable.length === 0) {
        // Nothing was paid in THIS run, so not `?justPaid=1`, whose banner
        // says "Your bank confirmed the payment".
        router.push("/orders");
        return;
      }

      const openable = payable.every((o) =>
        canOpenHandoff(handoffFromResponse({ handoff: o.handoff, publicKey, gatewayOrderId: o.gatewayOrderId })));
      if (!openable) {
        setErr("Payments are unavailable right now. Nothing has been charged.");
        return;
      }

      const done: string[] = [];
      for (let i = 0; i < payable.length; i++) {
        setProgress({ at: i + 1, of: payable.length });
        const outcome = await payOne(publicKey, payable[i]!);

        if (outcome === "paid") {
          done.push(payable[i]!.title);
          setPaid([...done]);
          continue;
        }

        /**
         * Stop at the first non-success, and say precisely where it
         * stopped. Carrying on would open a sheet for somebody who just
         * closed one.
         *
         * ⚠️  THE WORDING IS NOT INLINE ANY MORE, AND THAT IS THE FIX.
         *
         *     This block used to compose the sentence here, and it produced
         *     one that both claimed and denied a charge:
         *
         *       "The payment went through but we lost the connection
         *        confirming it. … Nothing has been charged. 1 still to pay."
         *
         *     `seriesStopMessage` owns it now, and its test asserts the
         *     invariant across every outcome shape rather than checking
         *     three sample strings — the defective version produced
         *     perfectly reasonable sentences in all the cases that were
         *     not the bug.
         */
        setErr(seriesStopMessage({ outcome, paidTitles: done, totalPayable: payable.length }));
        setProgress(null);
        return;
      }

      router.push("/orders?justPaid=1");
    } catch {
      setErr("Could not reach the server. Check Your payments before retrying.");
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  return (
    <>
      <button className="btn-primary mt-5 w-full" onClick={() => void pay()} disabled={busy}>
        {busy
          ? progress
            ? `Paying class ${progress.at} of ${progress.of}…`
            : "Starting…"
          /*
           * ⚠️  "Pay ₹1,299 for 1 classes" SHIPPED, ON THE PAY BUTTON.
           *
           *     The page two files away already pluralises correctly
           *     (`class{remaining.length === 1 ? "" : "es"}`), so the button
           *     contradicted its own screen — and it is the LAST thing a
           *     learner reads before parting with money, which is the worst
           *     place to look careless about counting.
           *
           *     It reaches 1 whenever a resumed series has exactly one class
           *     still owed, which is the ordinary end of every series.
           */
          : count === 1
            ? `Pay ${amountLabel} for 1 class`
            : `Start payment · ${amountLabel} for ${count} classes`}
      </button>

      {/*
        The payment-provider footnote that used to sit here has moved into a
        single line on the page, beneath this button — see the note there.
        It duplicated the refund panel's "each class is its own order" and
        put three separate claims between the buyer and the action.
      */}

      {progress && (
        <p role="status" className="mt-3 text-center text-sm font-semibold">
          Class {progress.at} of {progress.of}.
          {paid.length > 0 && ` ${paid.length} paid so far.`}
        </p>
      )}
      {dryRun && (
        <p role="status" className="mt-3 text-sm text-urgent">
          Test mode: the orders were created, but no money moved.
        </p>
      )}
      {err && <FormError className="mt-3">{err}</FormError>}
    </>
  );
}
