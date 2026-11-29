"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { UserRoundCheck } from "lucide-react";
import { rupees } from "@/lib/format/money";
import { useTerms } from "@/components/terminology/TerminologyProvider";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE LEARNER'S DECISION (migration 130)
 * ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  THIS IS AN OFFER, NOT AN ANNOUNCEMENT, AND THE COPY HAS TO MAKE
 *      THAT UNMISTAKABLE.
 *
 *      A learner chose a PERSON — often the exact reason they picked this
 *      class over another. Telling them "your class now has a different
 *      partner" and moving on is substitution of the goods after payment.
 *      So both options are given equal visual weight, declining is stated
 *      as free of penalty, and the refund figure is shown BEFORE they
 *      choose rather than after.
 *
 *  ⚠️  DOING NOTHING IS SAFE, AND IT SAYS SO. Silence counts as declining
 *      when the window closes, so an anxious reader must not fear that
 *      ignoring this hands their money to a stranger.
 */
export default function ReplacementNotice({
  sessionId,
  replacementName,
  replacementTitle,
  originalName,
  expiresAt,
  refundIfDeclinedPaise,
  alreadyAnswered,
}: {
  sessionId: string;
  replacementName: string | null;
  replacementTitle: string | null;
  originalName: string | null;
  expiresAt: string;
  /** What declining returns. Computed server-side; may legitimately be 0. */
  refundIfDeclinedPaise: number;
  alreadyAnswered: "accepted" | "declined" | null;
}) {
  const terms = useTerms();
  const router = useRouter();
  const [busy, setBusy] = useState<"accepted" | "declined" | null>(null);
  const [err, setErr] = useState("");
  const [done, setDone] = useState(alreadyAnswered);

  async function answer(response: "accepted" | "declined") {
    setBusy(response);
    setErr("");
    try {
      const res = await fetch(`/api/sessions/${sessionId}/replacement`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ response }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Could not record your answer.");
      setDone(response);
      router.refresh();
    } catch (reason) {
      setErr(reason instanceof Error ? reason.message : "Could not reach the server.");
    } finally {
      setBusy(null);
    }
  }

  if (done === "accepted") {
    return (
      <section className="card border-success/30 bg-success/5 p-5">
        <p className="flex items-center gap-2 text-sm font-bold text-success">
          <UserRoundCheck className="h-4 w-4" aria-hidden /> You are staying with this class
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          {replacementName ?? `A ${terms.partnerLower}`} will run it. Your seat is unchanged.
        </p>
      </section>
    );
  }

  if (done === "declined") {
    return (
      <section className="card p-5">
        <p className="text-sm font-bold">You have left this class</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {refundIfDeclinedPaise > 0
            ? `${rupees(refundIfDeclinedPaise)} is on its way back for the part nobody taught.`
            : "Nothing is owed back — everything scheduled was already delivered."}
        </p>
      </section>
    );
  }

  const closes = new Date(expiresAt).toLocaleString("en-IN", {
    day: "numeric", month: "short", hour: "numeric", minute: "2-digit",
  });

  return (
    <section className="card border-urgent/40 bg-urgent/10 p-5">
      <h2 className="text-sm font-bold">
        A different {terms.partnerLower} has offered to finish this class
      </h2>
      <p className="mt-2 text-sm">
        {originalName ?? `The original ${terms.partnerLower}`} cannot continue.{" "}
        <strong>{replacementName ?? "A partner"}</strong>
        {replacementTitle ? ` — ${replacementTitle}` : ""} has offered to take
        it on. This is your choice, not ours.
      </p>

      <div className="mt-4 flex flex-wrap gap-3">
        <button
          type="button"
          className="btn-primary"
          disabled={busy !== null}
          onClick={() => void answer("accepted")}
        >
          {busy === "accepted" ? "Saving…" : "Yes, continue with them"}
        </button>
        {/* Equal weight, deliberately. A declining option styled as an
            afterthought is not really an option. */}
        <button
          type="button"
          className="btn-ghost"
          disabled={busy !== null}
          onClick={() => void answer("declined")}
        >
          {busy === "declined"
            ? "Saving…"
            : refundIfDeclinedPaise > 0
              ? `No — refund me ${rupees(refundIfDeclinedPaise)}`
              : "No, take me out"}
        </button>
      </div>

      <p className="mt-3 text-xs text-muted-foreground">
        Declining costs you nothing: you are refunded for whatever has not
        been taught. If you do nothing by <strong>{closes}</strong> we treat
        that as declining and refund you anyway.
      </p>

      {err && <p role="alert" className="mt-3 text-sm text-destructive">{err}</p>}
    </section>
  );
}
