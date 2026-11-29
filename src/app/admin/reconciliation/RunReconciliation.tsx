"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/**
 * Compare one day's ledger against the aggregator's.
 *
 * ⚠️  THE BUTTON COMPARES. IT DOES NOT CORRECT.
 *
 *     Said on the control itself, not only in a comment, because the
 *     difference decides whether somebody presses it during an incident. A
 *     reconciliation that might change money state is one people are afraid
 *     to run, and a reconciliation nobody runs is worth nothing.
 *
 * ⚠️  DEFAULTS TO YESTERDAY, NOT TODAY. A gateway's own settlement file for
 *     today is incomplete until the day closes, so comparing today reports
 *     differences that are simply the day still happening.
 */
/**
 * ⚠️  COMPUTED ON THE SERVER AND PASSED IN, NOT CALLED DURING RENDER.
 *
 *     This ran as `useState(yesterday())` inside a client component, so the
 *     server computed it at T1 and the browser recomputed it at T2. Across
 *     UTC midnight those are DIFFERENT DAYS, and the value is the `value`
 *     attribute of a date input — React reports the mismatch and keeps the
 *     server's, so the field could read one day while the component's state
 *     held another, on the screen whose entire job is comparing a named
 *     day's ledger against the aggregator's.
 *
 *     A sub-second window once a day, which is precisely the kind of odds
 *     that never show up in testing and eventually do in production. Same
 *     defect class as `MilestoneProgress`, found by sweeping for the pattern
 *     rather than waiting for a second sighting.
 */
export default function RunReconciliation({ defaultRunDate }: { defaultRunDate: string }) {
  const router = useRouter();
  const [runDate, setRunDate] = useState(defaultRunDate);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  async function run() {
    setBusy(true); setMsg(""); setErr("");
    try {
      const res = await fetch("/api/admin/reconciliation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ runDate }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "The comparison could not run.");

      const d = json.data ?? {};
      setMsg(
        d.discrepancies > 0
          ? `${d.matched ?? 0} of ${d.compared ?? 0} matched · ${d.discrepancies} to look at below.`
          : `${d.matched ?? 0} of ${d.compared ?? 0} matched. Nothing differs.`
      );
      router.refresh();
    } catch (reason) {
      setErr(reason instanceof Error ? reason.message : "Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card space-y-3 p-5">
      <div>
        <h2 className="font-bold">Compare a day</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Reads both ledgers and records what differs. <strong>It moves no
          money and changes no order.</strong> Safe to run as often as you like.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label className="label" htmlFor="recon-date">Day</label>
          <input
            id="recon-date"
            type="date"
            className="input"
            value={runDate}
            // Same server-computed day as the initial value. This was
            // `yesterday()` — a second render-time clock read, and on the
            // `max` ATTRIBUTE, which is what React compares.
            max={defaultRunDate}
            onChange={(e) => setRunDate(e.target.value)}
          />
          <p className="mt-1 text-xs text-muted-foreground">
            Yesterday by default — today&apos;s settlement is still open.
          </p>
        </div>
        <button className="btn-primary" disabled={busy || !runDate} onClick={() => void run()}>
          {busy ? "Comparing…" : "Compare"}
        </button>
      </div>

      <div aria-live="polite" className="min-h-5">
        {msg && <p className="text-sm font-semibold">{msg}</p>}
        {err && <p role="alert" className="text-sm text-destructive">{err}</p>}
      </div>
    </section>
  );
}
