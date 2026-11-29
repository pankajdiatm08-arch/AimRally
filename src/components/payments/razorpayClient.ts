"use client";
import { brand } from "@/config/brand";
import { hslTokenToRgb, THEME_DEFAULTS } from "@/lib/branding/runtime";

/**
 * The colour Razorpay paints its sheet with, taken from the LIVE brand.
 *
 * ⚠️  THIS WAS HARDCODED `#4b3fd4`, AND IT HAD ALREADY DRIFTED.
 *
 *     The compiled primary is `245 63% 54%`, which is **#4c40d4**. So the
 *     literal was not even the brand colour it was copied from — one digit
 *     out, invisible side by side, and wrong.
 *
 *     Worse, it could not follow runtime branding at all (177): an operator
 *     renames the product and repaints the palette, and the payment sheet —
 *     the single screen where a learner is deciding whether to trust us with
 *     money — still shows the old indigo. A checkout that looks like a
 *     different company is a conversion problem before it is a design one.
 *
 * ⚠️  READ FROM `getComputedStyle`, NOT FROM THE CONFIG PAYLOAD.
 *
 *     The `--primary` custom property already carries whatever is in force:
 *     the compiled default, a runtime override injected by the layout, and
 *     the dark-mode value when dark is active. Reading the computed value
 *     means this needs no wiring and cannot fall out of step — there is
 *     exactly one source of truth and it is the one the rest of the UI is
 *     painted from.
 */
function brandThemeColor(): string {
  const fallback = THEME_DEFAULTS["theme.primary"]!;
  let token = fallback;
  try {
    const live = getComputedStyle(document.documentElement)
      .getPropertyValue("--primary")
      .trim();
    if (live) token = live;
  } catch {
    // No document (SSR, a test harness). The compiled default is correct.
  }
  const rgb = hslTokenToRgb(token) ?? hslTokenToRgb(fallback);
  // Kept in step with `--primary` (231 56% 25%, since 8 Oct). A stale
  // literal here paints the payment sheet in the OLD brand colour — the
  // note above records that this exact line had already drifted once.
  if (!rgb) return "#1c2763";
  return "#" + rgb.map((c) => c.toString(16).padStart(2, "0")).join("");
}

type RazorpaySuccess = {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
};

type RazorpayOptions = {
  key: string;
  amount: number;
  currency: "INR";
  name: string;
  description: string;
  order_id: string;
  handler: (response: RazorpaySuccess) => void | Promise<void>;
  modal?: { ondismiss?: () => void };
  theme?: { color?: string };
};

type RazorpayInstance = { open(): void; on(event: string, handler: (payload: unknown) => void): void };
type RazorpayConstructor = new (options: RazorpayOptions) => RazorpayInstance;

declare global {
  interface Window { Razorpay?: RazorpayConstructor }
}

let loader: Promise<void> | null = null;

/**
 * ⚠️  A FAILED LOAD MUST NOT BE CACHED. IT WAS, AND RETRY COULD NEVER WORK.
 *
 *     `loader` was assigned once and only ever cleared by a page reload, so
 *     a single flaky moment on the CDN — a dropped train connection, a
 *     captive portal, 4G handing over — poisoned checkout for the rest of
 *     the session. Every subsequent press returned the SAME rejected
 *     promise without re-requesting anything, so the learner pressing Pay
 *     again was not retrying; they were re-reading an old failure.
 *
 *     Two things are needed, and the second is easy to miss: clearing the
 *     cached promise is not enough on its own, because the failed `<script>`
 *     is still in the DOM. The `existing` branch below would find it, attach
 *     listeners to a node that has ALREADY fired its error, and wait
 *     forever — turning a recoverable failure into a hang. So the dead node
 *     is removed too, and the retry genuinely starts over.
 */
export function loadRazorpayCheckout(): Promise<void> {
  if (typeof window === "undefined") return Promise.reject(new Error("browser_required"));
  if (window.Razorpay) return Promise.resolve();
  if (loader) return loader;
  const attempt = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-mentorpool-razorpay="checkout"]');
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error("razorpay_script_failed")), { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.dataset.mentorpoolRazorpay = "checkout";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("razorpay_script_failed"));
    document.head.appendChild(script);
  });
  loader = attempt.catch((err: unknown) => {
    loader = null;
    document.querySelector('script[data-mentorpool-razorpay="checkout"]')?.remove();
    throw err;
  });
  return loader;
}

export async function openRazorpayCheckout(input: {
  publicKey: string;
  amountPaise: number;
  gatewayOrderId: string;
  description: string;
  /** The runtime brand name, when the caller has it. Falls back to compiled. */
  brandName?: string;
  onSuccess: (result: { paymentId: string; gatewayOrderId: string; signature: string }) => Promise<void>;
  onDismiss: () => void;
  onFailure: (message: string) => void;
}): Promise<void> {
  await loadRazorpayCheckout();
  if (!window.Razorpay) throw new Error("razorpay_unavailable");
  const checkout = new window.Razorpay({
    key: input.publicKey,
    amount: input.amountPaise,
    currency: "INR",
    // `brandName` when the caller has the runtime brand from `useBrand()`;
    // the compiled name otherwise, which is what it always used.
    name: input.brandName?.trim() || brand.name,
    description: input.description,
    order_id: input.gatewayOrderId,
    theme: { color: brandThemeColor() },
    modal: { ondismiss: input.onDismiss },
    handler: async (response) => {
      await input.onSuccess({
        paymentId: response.razorpay_payment_id,
        gatewayOrderId: response.razorpay_order_id,
        signature: response.razorpay_signature,
      });
    },
  });
  checkout.on("payment.failed", (payload) => {
    const p = payload as { error?: { description?: string; reason?: string } };
    input.onFailure(p.error?.description ?? p.error?.reason ?? "Payment was not completed.");
  });
  checkout.open();
}
