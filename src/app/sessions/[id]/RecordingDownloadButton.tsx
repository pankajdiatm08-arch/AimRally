"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { openGatewayCheckout } from "@/components/payments/gatewayCheckout";
import SandboxCheckoutSheet from "@/components/payments/SandboxCheckoutSheet";
import { rupees } from "@/lib/format/money";
import { canOpenHandoff, handoffFromResponse } from "@/lib/payments/handoff";
import type { CheckoutHandoff } from "@/lib/payments/handoff";
import type { RecordingDownloadOfferState } from "@/lib/db";

type SandboxOrder = { orderId: string; amountPaise: number };

/**
 * A small, deliberately separate purchase control for a personal offline
 * recording copy. Playback stays attendee-only and is never affected by this
 * component. The server repeats eligibility, offer, flag, payment and grant
 * checks for every action below.
 */
export default function RecordingDownloadButton({ recordingId }: { recordingId: string }) {
  const [offer, setOffer] = useState<RecordingDownloadOfferState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [sandboxOrder, setSandboxOrder] = useState<SandboxOrder | null>(null);

  const refreshOffer = useCallback(async () => {
    try {
      const response = await fetch(`/api/recordings/${recordingId}/download/offer`, {
        cache: "no-store",
      });
      const json = await response.json();
      if (!json.ok) {
        // A purchase control is not useful when this attendee cannot buy the
        // recording. Do not expose an internal eligibility reason here.
        setOffer(null);
        return;
      }
      setOffer(json.data as RecordingDownloadOfferState);
    } catch {
      setOffer(null);
    } finally {
      setLoading(false);
    }
  }, [recordingId]);

  useEffect(() => {
    void refreshOffer();
  }, [refreshOffer]);

  async function startCheckout() {
    setBusy(true);
    setError("");
    setMessage("");
    let handedOff = false;
    try {
      const response = await fetch(`/api/recordings/${recordingId}/download/checkout`, {
        method: "POST",
      });
      const json = await response.json();
      if (!json.ok) {
        setError(json.error?.message ?? "Could not start the purchase. Nothing has been charged.");
        return;
      }

      const data = json.data as {
        orderId: string;
        gatewayOrderId: string;
        amountPaise: number;
        publicKey: string | null;
        dryRun: boolean;
        handoff?: CheckoutHandoff | null;
      };

      if (data.dryRun) {
        // The sheet owns its own busy state. Leaving the launch spinner set
        // would disable every simulation choice before the tester can use it.
        setBusy(false);
        setSandboxOrder({ orderId: data.orderId, amountPaise: data.amountPaise });
        handedOff = true;
        return;
      }

      const handoff = handoffFromResponse(data);
      if (!canOpenHandoff(handoff)) {
        setError("Payments are unavailable right now. Nothing has been charged.");
        return;
      }

      handedOff = true;
      await openGatewayCheckout({
        handoff,
        publicKey: data.publicKey,
        gatewayOrderId: data.gatewayOrderId,
        amountPaise: data.amountPaise,
        description: "Personal offline recording copy",
        onSuccess: async () => {
          // Browser callbacks are not payment proof. The signed gateway
          // webhook alone creates the grant, so never claim the copy is ready
          // here. A refresh lets a captured webhook surface naturally.
          setBusy(false);
          setMessage(
            "Your payment was submitted. Offline access appears here once the payment provider confirms it. Please do not pay again."
          );
          window.setTimeout(() => void refreshOffer(), 3_000);
        },
        onDismiss: () => {
          setBusy(false);
          setMessage("");
        },
        onFailure: (reason) => {
          setBusy(false);
          setError(reason || "Payment was not completed. Nothing has been charged.");
        },
      });
    } catch {
      handedOff = false;
      setError("Could not reach the payment service. Nothing has been charged.");
    } finally {
      if (!handedOff) setBusy(false);
    }
  }

  async function simulateCapture() {
    if (!sandboxOrder) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/dev/recording-downloads/simulate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recordingId,
          orderId: sandboxOrder.orderId,
          outcome: "captured",
        }),
      });
      const json = await response.json();
      if (!json.ok) {
        setError(json.error?.message ?? "The simulated payment could not be recorded.");
        return;
      }
      setSandboxOrder(null);
      setMessage("Test payment confirmed. Your personal offline copy is ready.");
      await refreshOffer();
    } catch {
      setError("Could not record the simulated payment. Nothing has been charged.");
    } finally {
      setBusy(false);
    }
  }

  function simulateFailure() {
    setSandboxOrder(null);
    setBusy(false);
    setError("Payment was not completed. Nothing has been charged.");
  }

  function dismissSandbox() {
    setSandboxOrder(null);
    setBusy(false);
  }

  if (loading || !offer?.enabled || !offer.available) return null;

  if (offer.granted) {
    return (
      <div className="mt-4 border-t border-border pt-4">
        <p className="font-semibold">Personal offline copy</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Streaming remains available here. This download is for your own offline study.
        </p>
        <a
          href={`/api/recordings/${recordingId}/download`}
          className="btn-ghost mt-3 inline-flex items-center gap-2"
        >
          <Download className="h-4 w-4" aria-hidden /> Download your copy
        </a>
      </div>
    );
  }

  if (!offer.purchasable || offer.pricePaise == null) return null;
  const price = rupees(offer.pricePaise);

  return (
    <div className="mt-4 border-t border-border pt-4">
      {sandboxOrder && (
        <SandboxCheckoutSheet
          amountLabel={rupees(sandboxOrder.amountPaise)}
          description="Personal offline recording copy"
          busy={busy}
          assurance="This is a local test only. For a live purchase, the payment provider's own sheet opens here and your card or UPI details go only to it."
          onSuccess={() => void simulateCapture()}
          onFailure={simulateFailure}
          onDismiss={dismissSandbox}
        />
      )}
      <p className="font-semibold">Personal offline copy</p>
      <p className="mt-1 text-sm text-muted-foreground">
        Keep a copy for your own study. Streaming remains included here.
      </p>
      {offer.licenseVersion && (
        <p className="mt-1 text-xs text-muted-foreground">Licence: {offer.licenseVersion}</p>
      )}
      <button
        type="button"
        className="btn-ghost mt-3 inline-flex items-center gap-2"
        disabled={busy}
        onClick={() => void startCheckout()}
      >
        {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
        {busy ? "Preparing payment…" : `Get offline copy · ${price}`}
      </button>
      {message && <p role="status" className="notice-info mt-3">{message}</p>}
      {error && <p role="alert" className="notice-error mt-3">{error}</p>}
    </div>
  );
}
