"use client";

/**
 * Cashfree's browser checkout (JS SDK v3), with the same three exits as
 * `openRazorpayCheckout` — success, dismiss, failure — so every caller's
 * surrounding logic is unchanged.
 *
 * ⚠️  WRITTEN FROM CASHFREE'S PUBLIC DOCS; NO SANDBOX SESSION HAS EVER OPENED
 *     IT (16 Oct 2026: no Cashfree keys exist for this project). The SDK URL
 *     and the `checkout()` result shape are theirs, as documented; the
 *     sandbox walk-through in docs/PAYMENTS_GATEWAY_SWITCH.md §4 is what
 *     confirms them.
 *
 * ⚠️  CASHFREE'S BROWSER RESULT IS NOT SIGNED, AND IT IS NOT A VERDICT.
 *     `paymentDetails` arrives "whenever the payment is completed,
 *     irrespective of transaction status", and `error` covers both "closed
 *     the popup" and "the payment errored". So:
 *       · paymentDetails → `onSuccess` with no signature: the caller treats
 *         it as "awaiting confirmation" and the signed webhook decides;
 *       · error → `onDismiss`, which makes no claim either way about money.
 *         Saying "nothing was charged" after an error Cashfree does not let
 *         us tell apart from a closed sheet would be a guess about somebody's
 *         money.
 */

type CashfreeCheckoutResult = {
  error?: { message?: string; code?: string };
  redirect?: boolean;
  paymentDetails?: { paymentMessage?: string };
};

type CashfreeInstance = {
  checkout(options: { paymentSessionId: string; redirectTarget?: "_modal" | "_self" | "_blank" | "_top" }): Promise<CashfreeCheckoutResult>;
};

declare global {
  interface Window { Cashfree?: (options: { mode: "sandbox" | "production" }) => CashfreeInstance }
}

const SDK = "https://sdk.cashfree.com/js/v3/cashfree.js";
let loader: Promise<void> | null = null;

/** Same failure-is-not-cached rule as `loadRazorpayCheckout` — see the note there. */
export function loadCashfreeCheckout(): Promise<void> {
  if (typeof window === "undefined") return Promise.reject(new Error("browser_required"));
  if (window.Cashfree) return Promise.resolve();
  if (loader) return loader;
  const attempt = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-mentorpool-cashfree="checkout"]');
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error("cashfree_script_failed")), { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = SDK;
    script.async = true;
    script.dataset.mentorpoolCashfree = "checkout";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("cashfree_script_failed"));
    document.head.appendChild(script);
  });
  loader = attempt.catch((err: unknown) => {
    loader = null;
    document.querySelector('script[data-mentorpool-cashfree="checkout"]')?.remove();
    throw err;
  });
  return loader;
}

/** Resolves once the sheet has closed and exactly one exit has fired. */
export async function openCashfreeCheckout(input: {
  paymentSessionId: string;
  mode: "sandbox" | "production";
  onSuccess: () => Promise<void>;
  onDismiss: () => void;
  onFailure: (message: string) => void;
}): Promise<void> {
  await loadCashfreeCheckout();
  if (!window.Cashfree) throw new Error("cashfree_unavailable");
  const cashfree = window.Cashfree({ mode: input.mode });
  const result = await cashfree.checkout({ paymentSessionId: input.paymentSessionId, redirectTarget: "_modal" });
  if (result?.paymentDetails) {
    await input.onSuccess();
    return;
  }
  if (result?.redirect) {
    // The page is navigating to the bank; the return route brings them back.
    return;
  }
  input.onDismiss();
}
