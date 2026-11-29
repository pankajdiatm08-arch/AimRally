"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import FormError from "@/components/common/FormError";

/**
 * The pay half of a pay-for-me link.
 *
 * The signed-out case is not an error and is not styled as one — it is the
 * common case. A parent opening their child's link has no account and no
 * reason to have one yet, so the copy asks for one passwordless step
 * rather than presenting a failure.
 */
export default function PayForClient({
  token,
  amountLabel,
  learnerName,
  signedIn,
}: {
  token: string;
  amountLabel: string;
  learnerName: string;
  signedIn: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState(false);

  async function pay() {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch(`/api/pay/${encodeURIComponent(token)}`, { method: "POST" });
      const json = await res.json();
      if (json.ok) {
        setDone(true);
        router.refresh();
      } else {
        setErr(json.error?.message ?? "Could not pay. Nothing has been charged.");
      }
    } catch {
      setErr("Could not reach the server. Nothing has been charged.");
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <p role="status" className="notice-success mt-5 p-4">
        Paid. {learnerName}&apos;s seat is confirmed and they have been told.
        Any refund comes back to <strong>you</strong>, not to them.
      </p>
    );
  }

  if (!signedIn) {
    return (
      <div className="mt-5">
        <a
          href={`/login?next=${encodeURIComponent(`/pay/${token}`)}`}
          className="btn-primary w-full justify-center"
        >
          Sign in to pay {amountLabel}
        </a>
        <p className="mt-2 text-center text-xs text-foreground">
          One step, no password, so any refund comes back to you.
        </p>
      </div>
    );
  }

  return (
    <>
      <button className="btn-primary mt-5 w-full" onClick={pay} disabled={busy}>
        {busy ? "Paying…" : `Pay ${amountLabel} for ${learnerName}`}
      </button>
      <p className="mt-2 text-center text-xs text-foreground">
        {/* 284: true under both business models — no custodian named. */}
        Kept safe until the class runs. Refunds return to the way you paid.
      </p>
      {err && <FormError className="mt-3">{err}</FormError>}
    </>
  );
}
