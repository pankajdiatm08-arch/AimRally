"use client";
import { openRazorpayCheckout } from "./razorpayClient";
import { openCashfreeCheckout } from "./cashfreeClient";
import { isHttpsUrl, type CheckoutHandoff, type HandoffSuccess } from "@/lib/payments/handoff";

/**
 * 285. Open whichever provider the server's handoff names, with the same
 * three exits for all of them.
 *
 *   modal / razorpay   `openRazorpayCheckout`, with EXACTLY the arguments the
 *                      callers passed before 285 — `publicKey` and
 *                      `gatewayOrderId` are the response's own top-level
 *                      fields, not the handoff's copies, so Razorpay's sheet
 *                      is opened byte-for-byte as it always was.
 *   modal / cashfree   `openCashfreeCheckout`.
 *   redirect           navigate to the provider's https page.
 *   form_post          POST a hidden form to the provider's https action.
 *
 * Only Razorpay's success carries a signature `/api/payments/confirm` can
 * check, so only Razorpay's `onSuccess` gets one. For the others success
 * means "awaiting confirmation": the signed webhook decides (rule 7).
 *
 * Returns "navigating" when the page is leaving, so a caller does not reset
 * its button under a page that is about to unload.
 */
export async function openGatewayCheckout(input: {
  handoff: CheckoutHandoff;
  /** The response's top-level fields — what Razorpay's sheet has always used. */
  publicKey: string | null;
  gatewayOrderId: string;
  amountPaise: number;
  description: string;
  brandName?: string;
  onSuccess: (result: HandoffSuccess) => Promise<void>;
  onDismiss: () => void;
  onFailure: (message: string) => void;
}): Promise<"sheet" | "navigating"> {
  const h = input.handoff;
  switch (h.kind) {
    case "modal":
      if (h.sdk === "razorpay") {
        if (!input.publicKey) throw new Error("razorpay_key_missing");
        await openRazorpayCheckout({
          publicKey: input.publicKey,
          amountPaise: input.amountPaise,
          gatewayOrderId: input.gatewayOrderId,
          description: input.description,
          ...(input.brandName !== undefined ? { brandName: input.brandName } : {}),
          onSuccess: (r) => input.onSuccess({ gateway: "razorpay", ...r }),
          onDismiss: input.onDismiss,
          onFailure: input.onFailure,
        });
        return "sheet";
      }
      await openCashfreeCheckout({
        paymentSessionId: h.paymentSessionId,
        mode: h.mode,
        onSuccess: () => input.onSuccess({ gateway: "cashfree", gatewayOrderId: input.gatewayOrderId || null }),
        onDismiss: input.onDismiss,
        onFailure: input.onFailure,
      });
      return "sheet";

    case "redirect":
      if (!isHttpsUrl(h.url)) throw new Error("handoff_url_not_https");
      window.location.assign(h.url);
      return "navigating";

    case "form_post": {
      if (!isHttpsUrl(h.action)) throw new Error("handoff_action_not_https");
      const form = document.createElement("form");
      form.method = "POST";
      form.action = h.action;
      form.style.display = "none";
      for (const [name, value] of Object.entries(h.fields)) {
        const field = document.createElement("input");
        field.type = "hidden";
        field.name = name;
        field.value = value;
        form.appendChild(field);
      }
      document.body.appendChild(form);
      form.submit();
      return "navigating";
    }

    case "sandbox":
      // Dry run: the caller's own sandbox sheet stands in. Never reached by a
      // caller that checks `dryRun` first, which they all do.
      throw new Error("sandbox_handoff_has_no_gateway");
  }
}
