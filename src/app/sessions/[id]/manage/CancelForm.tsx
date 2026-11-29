"use client";
import { terms } from "@/config/terminology";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { CircleAlert } from "lucide-react";
import SectionPanel from "@/components/layout/SectionPanel";
import { rupees } from "@/lib/format/money";

export type Owed = {
  learnerName: string;
  paidPaise: number;
  owedPaise: number;
  tier: string | null;
};

/**
 * F2 — cancellation, and F37 withdrawal, side by side.
 *
 * ⚠️  THE CONSEQUENCE IS SHOWN BEFORE THE BUTTON. How many learners, what
 *     each is owed under the terms they actually bought under, and that an
 *     abandonment flag will be recorded. A mentor who discovers the flag
 *     afterwards will believe it was hidden from them, and they will be
 *     right.
 *
 * ⚠️  BOTH OPTIONS ARE OFFERED WHERE BOTH APPLY, because they are genuinely
 *     different and the mentor cannot be expected to know which they want:
 *
 *       withdraw — nothing delivered yet. Full refunds, NO flag, and the
 *                  pool survives so the learners keep their group.
 *       cancel   — the general case. Refunds follow each learner's frozen
 *                  policy, and an abandonment flag is recorded.
 *
 *     Presenting only "cancel" would quietly cost an honest early exit a
 *     mark on their profile they did not need to take.
 */
export default function CancelForm({
  sessionId,
  owed,
  canWithdraw,
  fromPool,
}: {
  sessionId: string;
  owed: Owed[];
  /** True when no milestone has been delivered — F37 is available. */
  canWithdraw: boolean;
  fromPool: boolean;
}) {
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState<"cancel" | "withdraw" | null>(null);
  const [err, setErr] = useState("");
  const [done, setDone] = useState<string | null>(null);

  const totalOwed = owed.reduce((sum, o) => sum + o.owedPaise, 0);
  const totalPaid = owed.reduce((sum, o) => sum + o.paidPaise, 0);
  const shortfall = totalPaid - totalOwed;

  async function act(kind: "cancel" | "withdraw") {
    setBusy(kind);
    setErr("");
    try {
      const url =
        kind === "withdraw"
          ? `/api/sessions/${sessionId}/withdraw`
          : `/api/sessions/${sessionId}/cancel`;

      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reason.trim() }),
      });
      const json = await res.json();

      if (json.ok) {
        setDone(
          kind === "withdraw"
            /*
              "abandonment flag" is what the COLUMN means, not what the
              person did. Shown to someone mid-cancellation it reads as a
              punishment being logged against them in language they cannot
              check. Say what actually becomes visible, and to whom.
            */
            ? `Withdrawn. ${json.data.ordersRefunded} learner(s) refunded in full, and nothing is added to your public record${
                json.data.poolReopened ? `. The learning pool is back open for another ${terms.partnerLower}` : ""
              }.`
            : `Cancelled. ${
                json.data.abandonmentFlagged
                  ? "This will show on your public record as a cancelled class."
                  : "Nothing was added to your public record."
              }`
        );
        router.refresh();
      } else {
        setErr(json.error?.message ?? "Could not do that. Nothing has changed.");
      }
    } catch {
      setErr("Could not reach the server. Nothing has changed.");
    } finally {
      setBusy(null);
    }
  }

  if (done) {
    return (
      <div className="rounded-xl border border-success/30 bg-success/10 p-5 text-sm text-success">
        {done}
      </div>
    );
  }

  const ready = reason.trim().length >= 3 && confirm.trim().toUpperCase() === "CANCEL";

  return (
    // 9 Oct: the urgent panel — the one control here that refunds people
    // and marks a record — with its form on a white card.
    <SectionPanel tone="urgent" icon={CircleAlert} title="Cancel or step away">
    <div className="card p-5">
      {/* ── The consequence, before anything else ────────────────────── */}
      {owed.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nobody has paid for this class, so there is no money to return.
        </p>
      ) : (
        <div className="rounded-lg border border-urgent/30 bg-urgent/10 p-4 text-sm text-urgent">
          <p className="font-bold">
            {owed.length} learner{owed.length === 1 ? "" : "s"} paid for this.
          </p>
          <p className="mt-1">Under the terms each of them bought under:</p>

          <ul className="mt-2 space-y-1">
            {owed.map((o, i) => (
              <li key={i} className="flex flex-wrap justify-between gap-2">
                <span>
                  {o.learnerName}
                  {o.tier && <span className="text-xs"> ({o.tier})</span>}
                </span>
                <span className="tabular-nums">
                  paid {rupees(o.paidPaise)} · <strong>gets {rupees(o.owedPaise)} back</strong>
                </span>
              </li>
            ))}
          </ul>

          <p className="mt-3 border-t border-urgent/30 pt-2">
            <strong>{rupees(totalOwed)}</strong> returned in total
            {shortfall > 0 && (
              <>
                {" "}
                — {rupees(shortfall)} stays with you under their policies. Keeping it
                is often disputed, so consider whether it is worth it.
              </>
            )}
          </p>
        </div>
      )}

      <div className="mt-4">
        {/*
          ⚠️  `cancel-reason`, NOT `reason`. RescheduleForm ON THE SAME PAGE
              USED `reason` TOO.
              Two elements with one id is invalid HTML; the practical damage
              is that `htmlFor` binds a screen reader to whichever the
              browser found first, so one of the two textareas was announced
              with the other's label — and any locator for it is ambiguous,
              which is how an automation script hit a strict-mode violation
              rather than a clean failure.
        */}
        <label className="label" htmlFor="cancel-reason">Why? (learners see this)</label>
        <input
          id="cancel-reason"
          className="input"
          value={reason}
          placeholder="Family emergency"
          onChange={(e) => setReason(e.target.value)}
        />
      </div>

      <label className="label mt-3" htmlFor="confirm">Type CANCEL to confirm</label>
      <input
        id="confirm"
        className="input"
        value={confirm}
        autoComplete="off"
        onChange={(e) => setConfirm(e.target.value)}
      />

      {/* ── F37, offered first where it applies ─────────────────────── */}
      {canWithdraw && (
        <div className="mt-5 rounded-lg border border-success/30 bg-success/10 p-4">
          <p className="font-bold text-success">
            You have not delivered anything yet — withdraw instead
          </p>
          {/* Said as what becomes visible, matching the confirmation above —
              "abandonment flag" is the column's name, not something a
              partner can check. */}
          <p className="mt-1 text-sm text-success">
            Everyone gets a <strong>full</strong> refund, <strong>nothing is added to
            your public record</strong>
            {fromPool && <>, and <strong>the group survives</strong> so the learners can
            find another {terms.partnerLower}</>}
            . Stepping away early is not the thing we penalise; not turning up is.
          </p>
          {/* Green stays green, through the token: this is the good exit.
              `brightness`, not a darker raw shade, for the hover. */}
          <button
            className="btn-primary mt-3 bg-success text-success-foreground hover:bg-success hover:brightness-90"
            onClick={() => void act("withdraw")}
            disabled={busy !== null || !ready}
          >
            {busy === "withdraw" ? "Withdrawing…" : "Withdraw — full refunds, nothing on your record"}
          </button>
        </div>
      )}

      <div className="mt-5 border-t border-border pt-4">
        <p className="text-sm text-muted-foreground">
          Cancelling shows on your public record as a{" "}
          <strong>cancelled class</strong> and lowers how many classes you may
          run at once.
        </p>
        <button
          className="btn-danger mt-3"
          onClick={() => void act("cancel")}
          disabled={busy !== null || !ready}
        >
          {busy === "cancel" ? "Cancelling…" : "Cancel the class"}
        </button>
      </div>

      {err && <p role="alert" className="mt-3 text-sm text-destructive">{err}</p>}
    </div>
    </SectionPanel>
  );
}
