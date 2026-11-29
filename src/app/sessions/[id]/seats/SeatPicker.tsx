"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Users } from "lucide-react";
import SectionPanel from "@/components/layout/SectionPanel";
import { openGatewayCheckout } from "@/components/payments/gatewayCheckout";
import { canOpenHandoff, handoffFromResponse } from "@/lib/payments/handoff";
import { rupees } from "@/lib/format/money";
import FormError from "@/components/common/FormError";
import Avatar from "@/components/media/Avatar";

export type Candidate = {
  userId: string;
  name: string;
  alreadyPaid: boolean;
  /** An approved photograph, resolved server-side; absent means the lettermark. */
  imageUrl?: string | null;
};

/**
 * F4 — buy several seats at once.
 *
 * ⚠️  ALL OR NOTHING, AND THE SCREEN MUST NOT IMPLY OTHERWISE. The RPC
 *     creates NOTHING if any one seat is already taken — so a partial
 *     success is impossible and must not be suggested by the copy, the
 *     button, or a per-row spinner.
 *
 *     The failure that matters: somebody selects five friends, one has
 *     already paid, and the whole order is refused. If the screen implied
 *     "four went through" they would believe four seats were bought and
 *     find out at the session.
 *
 * ⚠️  The total is a PREVIEW. The amount charged is computed server-side
 *     from the session price and the seat count — two places computing one
 *     price is two places to disagree, and the one the payer reads would not
 *     be the one that charges them.
 */
export default function SeatPicker({
  sessionId,
  candidates,
  seatPricePaise,
  seatsLeft,
}: {
  sessionId: string;
  candidates: Candidate[];
  seatPricePaise: number;
  seatsLeft: number;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [taken, setTaken] = useState<string | null>(null);

  const available = candidates.filter((c) => !c.alreadyPaid);
  const preview = selected.size * seatPricePaise;
  const overCapacity = selected.size > seatsLeft;

  function toggle(userId: string) {
    setErr("");
    setTaken(null);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  }

  /**
   * ⚠️  THIS BUTTON SAID "BUY" AND OPENED NO PAYMENT SHEET.
   *
   *     It posted to `/api/payments/seats` and, on success, went straight to
   *     `/orders`. That call reserves the seats and creates a payable order —
   *     so pressing "Buy 4 seats" took four seats out of a finite capacity,
   *     created an order nobody paid, and told four people their seat had
   *     been paid for. Three parties misinformed, inventory held, no money.
   *
   *     The failure mode is worse than a dead end because it looked like it
   *     worked: `/orders` genuinely listed the order.
   *
   *     Found by an external audit. It survived here and not next door in
   *     single-seat checkout for one measurable reason — `/sessions/[id]/seats`
   *     is referenced by no script, test or feature file, and the single-seat
   *     path is covered by `probe:purchase`.
   */
  async function buy() {
    setBusy(true);
    setErr("");
    setTaken(null);

    try {
      const res = await fetch("/api/payments/seats", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId, beneficiaries: [...selected] }),
      });
      const json = await res.json();

      if (!json.ok) {
        if (json.error?.code === "SEAT_ALREADY_PAID") {
          // Named explicitly, because "something went wrong" would leave the
          // payer re-trying the same selection forever.
          setTaken(
            "One of the people you chose already has a paid seat. " +
            "Nothing was charged and no seats were bought — remove them and try again."
          );
        } else {
          setErr(json.error?.message ?? "Could not buy those seats. Nothing was charged.");
        }
        return;
      }

      const { orderId, gatewayOrderId, amountPaise, publicKey, dryRun, seats } = json.data as {
        orderId: string; gatewayOrderId: string; amountPaise: number;
        publicKey: string | null; dryRun: boolean; seats: number;
      };

      // Dry run has no gateway. The seats are reserved and the order exists;
      // say that rather than implying a charge.
      if (dryRun) {
        router.push("/orders");
        return;
      }

      // 285: which provider's sheet to open; absent means Razorpay, as always.
      const handoff = handoffFromResponse(json.data);
      if (!canOpenHandoff(handoff)) {
        setErr("Payments are unavailable right now. Nothing has been charged.");
        return;
      }

      await openGatewayCheckout({
        handoff,
        publicKey,
        amountPaise,
        gatewayOrderId,
        description: `${seats} seat${seats === 1 ? "" : "s"}`,
        onSuccess: async (result) => {
          // Only Razorpay's browser result is signed; for any other provider
          // the webhook decides and the orders page shows what it decided.
          if (result.gateway !== "razorpay") {
            router.push("/orders");
            return;
          }
          const { paymentId, gatewayOrderId: gid, signature } = result;
          try {
            const confirm = await fetch("/api/payments/confirm", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ orderId, gatewayOrderId: gid, paymentId, signature }),
            });
            const confirmed = await confirm.json();
            if (!confirmed.ok) {
              // Never say money did not move when it may have.
              setErr(
                confirmed.error?.message ??
                "Your bank confirmed the payment, but we could not verify the handoff. " +
                "Check Your payments in a few minutes before trying again."
              );
              setBusy(false);
              return;
            }
            router.push("/orders?justPaid=1");
          } catch {
            setErr(
              "The payment went through but we lost the connection confirming it. " +
              "Check Your payments before retrying."
            );
            setBusy(false);
          }
        },
        onDismiss: () => {
          // The seats are held, not bought. Saying so is the difference
          // between someone retrying and someone turning up unpaid.
          setErr(
            `Payment was closed, so nothing has been charged. The ${seats} seat${seats === 1 ? " is" : "s are"} ` +
            "held for you for now — press Buy again to finish, or leave it and the hold is released."
          );
          setBusy(false);
        },
        onFailure: (message) => {
          setErr(`${message} Nothing has been charged.`);
          setBusy(false);
        },
      });
      return;
    } catch {
      setErr("Could not reach the server. Nothing was charged.");
    } finally {
      // The gateway path sets this itself in each callback, because the sheet
      // outlives this function.
      if (!document.querySelector(".razorpay-container")) setBusy(false);
    }
  }

  return (
    // 9 Oct: the forming panel (seats for your group), the picker on a
    // white card. The price line stays plain ink: money is never coloured.
    <SectionPanel
      tone="forming"
      icon={Users}
      title="Who are you paying for?"
      description={<>
        {rupees(seatPricePaise)} per seat · {seatsLeft} seat{seatsLeft === 1 ? "" : "s"} left.
        Refunds come back to <strong>you</strong>, not to them.
      </>}
    >
    <div className="card p-5">
      {available.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Everybody in your group already has a paid seat.
        </p>
      ) : (
        <ul className="space-y-2">
          {candidates.map((c) => (
            <li key={c.userId}>
              {/*
                Already covered is a DONE state, so it is the success tint
                with the word, not a 60%-opacity row that read as broken.
              */}
              <label
                className={`flex items-center gap-3 rounded-lg border p-3 ${
                  c.alreadyPaid
                    ? "cursor-not-allowed border-success/30 bg-success/10"
                    : selected.has(c.userId)
                      ? "cursor-pointer border-primary bg-accent"
                      : "cursor-pointer border-border bg-card hover:border-primary/40"
                }`}
              >
                <input
                  type="checkbox"
                  className="h-4 w-4 shrink-0 accent-[hsl(var(--primary))]"
                  checked={selected.has(c.userId)}
                  disabled={c.alreadyPaid}
                  onChange={() => toggle(c.userId)}
                />
                <Avatar
                  name={c.name.replace(/ \(you\)$/, "")}
                  userId={c.userId}
                  size="sm"
                  imageUrl={c.imageUrl ?? null}
                />
                <span className="min-w-0 flex-1">
                  <span className="font-semibold">{c.name}</span>
                  {c.alreadyPaid && (
                    <span className="block text-sm font-semibold text-success">
                      Already has a paid seat
                    </span>
                  )}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-4 border-t border-border pt-4">
        <div className="flex items-baseline justify-between">
          <span className="text-sm text-muted-foreground">
            {selected.size} seat{selected.size === 1 ? "" : "s"}
          </span>
          <span className="amount text-lg">{rupees(preview)}</span>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          Estimate. The exact amount is calculated when you pay.
        </p>

        {overCapacity && (
          <p className="mt-3 rounded-lg border border-urgent/30 bg-urgent/10 p-3 text-sm text-urgent">
            Only {seatsLeft} seat{seatsLeft === 1 ? "" : "s"} left — choose fewer.
          </p>
        )}

        {/* Stated before the button, because it is the outcome people get
            wrong. */}
        {selected.size > 1 && (
          <p className="mt-3 text-sm text-muted-foreground">
            All {selected.size} seats are bought together. If any one of them
            cannot be taken, <strong>none</strong> are bought and nothing is
            charged.
          </p>
        )}

        <button
          className="btn-primary mt-4 w-full"
          onClick={() => void buy()}
          disabled={busy || selected.size === 0 || overCapacity}
        >
          {busy
            ? "Buying…"
            : `Buy ${selected.size || ""} seat${selected.size === 1 ? "" : "s"}`.trim()}
        </button>

        {taken && (
          <p role="alert" className="mt-3 rounded-lg border border-urgent/30 bg-urgent/10 p-3 text-sm text-urgent">
            {taken}
          </p>
        )}
        {err && <FormError className="mt-3">{err}</FormError>}
      </div>
    </div>
    </SectionPanel>
  );
}
