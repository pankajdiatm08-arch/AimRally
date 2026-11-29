"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

/**
 * One button per tranche.
 *
 * ⚠️  A TRANCHE THAT CANNOT BE RELEASED IS NOT A BUTTON. Already released,
 *     disputed, not yet delivered, or blocked at the order level — each shows
 *     what it is instead. An operator clicking through refusals learns to
 *     ignore the codes, and the one that mattered goes with them.
 *
 *     Nothing here decides entitlement. `release_payout` re-derives all of
 *     it and will refuse regardless of what this component believes.
 */
export default function ReleaseControls({
  orderId,
  tranches,
  released,
  disputed,
  deliveredCount,
  blocked,
  mentorAmountPaise,
}: {
  orderId: string;
  tranches: number[];
  released: number[];
  disputed: number[];
  deliveredCount: number;
  blocked: boolean;
  /**
   * ⚠️  MIGRATION 040. A release now pays exactly ONE tranche's fair share —
   *     `floor(mentorAmountPaise / tranches.length)`, with the LAST
   *     unreleased tranche taking whatever is actually left over (so
   *     rounding and any refund since the previous release land there, the
   *     same "remainder to whoever is last" rule already used for
   *     co-mentor splits). Shown per button so an admin knows what clicking
   *     it actually pays, rather than discovering it in the result banner.
   */
  mentorAmountPaise: number;
  /** 283. The payout method in force, named in the result so nobody expects a transfer under Manual. */
  payoutMethodLabel?: string | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(0);
  const [err, setErr] = useState("");
  const [done, setDone] = useState("");

  async function release(tranche: number) {
    setBusy(tranche);
    setErr("");
    setDone("");
    try {
      const res = await fetch("/api/payments/payouts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId, tranche }),
      });
      const json = await res.json();
      if (json.ok) {
        const paise = Number(json.data?.releasedPaise ?? 0);
        const byHand = json.data?.payoutMethod === "manual"
          ? " It is waiting under Tutors to pay: pay the partner's UPI ID, then record the reference." : "";
        setDone(
          (paise > 0
            ? `Released ₹${(paise / 100).toFixed(2)}.`
            : "Released.") + byHand
        );
        router.refresh();
      } else {
        setErr(json.error?.message ?? "Could not release it.");
      }
    } catch {
      setErr("Could not reach the server. Nothing was released.");
    } finally {
      setBusy(0);
    }
  }

  return (
    <>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {tranches.map((t) => {
          if (released.includes(t)) {
            return (
              <span
                key={t}
                className="rounded-full border border-success/40 bg-success/10 px-3 py-1 text-xs font-medium text-success"
              >
                Milestone {t} · released
              </span>
            );
          }
          if (disputed.includes(t)) {
            return (
              <span
                key={t}
                className="rounded-full border border-destructive/40 bg-destructive/10 px-3 py-1 text-xs font-medium text-destructive"
              >
                Milestone {t} · disputed
              </span>
            );
          }
          if (t > deliveredCount) {
            return (
              <span
                key={t}
                className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground"
              >
                Milestone {t} · not delivered yet
              </span>
            );
          }
          if (blocked) {
            return (
              <span
                key={t}
                className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground"
              >
                Milestone {t} · blocked, see above
              </span>
            );
          }
          // The last unreleased tranche absorbs rounding and any refund
          // since the previous release, so its true amount can only be
          // known server-side — shown as "the rest" rather than a guess.
          const isLastUnreleased =
            tranches.filter((x) => !released.includes(x)).every((x) => x >= t);
          const nominal = Math.floor(mentorAmountPaise / tranches.length);
          const amountLabel = isLastUnreleased && released.length > 0
            ? "the rest"
            : `₹${(nominal / 100).toLocaleString("en-IN")}`;

          return (
            <button
              key={t}
              className="btn-primary text-xs"
              onClick={() => void release(t)}
              disabled={busy !== 0}
            >
              {busy === t ? "Releasing…" : `Release milestone ${t} · ${amountLabel}`}
            </button>
          );
        })}
      </div>

      {done && <p className="mt-3 text-sm text-success">{done}</p>}
      {err && <p role="alert" className="mt-3 text-sm text-destructive">{err}</p>}
    </>
  );
}
