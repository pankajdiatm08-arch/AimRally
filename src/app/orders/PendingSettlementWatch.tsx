"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, RefreshCw } from "lucide-react";

/**
 * KEEPS THE PROMISE THE BANNER ABOVE MAKES.
 *
 * ⚠️  `/orders` told people "The order below will move to 'Held' once it
 *     lands" and then never checked. There was no polling, no subscription
 *     and no refresh control anywhere under `src/app/orders` — the page is a
 *     server component, so the ledger settled on the server while the open
 *     tab kept showing the old status until the person happened to reload.
 *
 *     The webhook is authoritative and usually instant, which is exactly why
 *     this was easy to miss in testing: refresh by hand a second later and it
 *     looks fine. On a slow settlement the product silently stops telling the
 *     truth about somebody's money.
 *
 * ⚠️  BOUNDED, AND BACKING OFF. Five checks over about thirty seconds, then
 *     it stops and hands over a button. An unbounded poll on a payments page
 *     is a tab that hammers the origin all afternoon on the one screen where
 *     a person is most likely to leave it open and walk away.
 *
 *     It does not claim the payment failed when the budget runs out, because
 *     it has learned nothing that would justify that. It says it stopped
 *     checking.
 */
const BACKOFF_MS = [2_000, 3_000, 5_000, 8_000, 12_000];

export function PendingSettlementWatch({ pending }: { pending: boolean }) {
  const router = useRouter();
  const [attempt, setAttempt] = useState(0);
  const [manualBusy, setManualBusy] = useState(false);

  useEffect(() => {
    if (!pending || attempt >= BACKOFF_MS.length) return;
    const timer = setTimeout(() => {
      router.refresh();
      setAttempt((a) => a + 1);
    }, BACKOFF_MS[attempt]);
    return () => clearTimeout(timer);
  }, [pending, attempt, router]);

  const checkNow = useCallback(() => {
    setManualBusy(true);
    router.refresh();
    // Purely so the control acknowledges the press. `router.refresh()` gives
    // no completion signal, and a button that does nothing visible reads as
    // broken — which is what sends somebody to the Pay button again.
    setTimeout(() => setManualBusy(false), 1_200);
  }, [router]);

  // Settled. The parent re-renders with the real status, so there is nothing
  // for this to say.
  if (!pending) return null;

  const exhausted = attempt >= BACKOFF_MS.length;

  return (
    <p
      role="status"
      // Inherits the notice's own colour: grey text on its green tint read
      // as faded, on the one line that says "do not pay again".
      className="mt-2 flex flex-wrap items-center gap-2 text-sm"
    >
      {exhausted ? (
        <>
          <span>
            Still waiting on the confirmation. Your payment is safe with the payment
            provider — please do not pay again.
          </span>
          <button
            type="button"
            onClick={checkNow}
            disabled={manualBusy}
            className="btn-ghost btn-sm gap-1.5"
          >
            {manualBusy
              ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
              : <RefreshCw className="h-3.5 w-3.5" aria-hidden />}
            Check again
          </button>
        </>
      ) : (
        <>
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
          <span>Checking for the confirmation…</span>
        </>
      )}
    </p>
  );
}
