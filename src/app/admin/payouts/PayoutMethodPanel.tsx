"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import type { PayoutMethod, PayoutMethodSettings } from "@/lib/db/types";
import { PAYOUT_METHODS, PAYOUT_METHOD_DETAIL, PAYOUT_METHOD_LABEL, WEEKDAYS } from "@/lib/payments/payoutMethods";

/**
 * 283. How a released payout reaches the partner. The change is finance's,
 * needs a reason, and is audited in Postgres. A payout already released keeps
 * the method it was released under, whatever is chosen here — said on the
 * screen so nobody expects a switch to move money already on its way.
 */
export default function PayoutMethodPanel({
  settings, automaticReady, automaticNotReadyReason,
}: {
  settings: PayoutMethodSettings;
  automaticReady: boolean;
  automaticNotReadyReason: string | null;
}) {
  const router = useRouter();
  const [choice, setChoice] = useState<PayoutMethod>(settings.method);
  const [reason, setReason] = useState("");
  const [schedule, setSchedule] = useState(settings.automaticSchedule);
  const [weekday, setWeekday] = useState(settings.automaticWeekday);
  const [days, setDays] = useState(settings.automaticDaysAfterClass);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState("");

  async function post(body: Record<string, unknown>, success: string) {
    setBusy(true); setErr(""); setDone("");
    try {
      const res = await fetch("/api/admin/payouts/method", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const json = await res.json();
      if (json.ok) { setDone(success); setReason(""); router.refresh(); }
      else setErr(json.error?.message ?? "Could not save it.");
    } catch {
      setErr("Could not reach the server. Nothing was changed.");
    } finally {
      setBusy(false);
    }
  }

  const reasonOk = reason.trim().length >= 5;
  const scheduleChanged = schedule !== settings.automaticSchedule || weekday !== settings.automaticWeekday
    || days !== settings.automaticDaysAfterClass;

  return (
    <section aria-labelledby="payout-method-heading" className="card mb-6 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="payout-method-heading" className="text-lg font-bold">Payout method</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            How a released payout reaches the partner. A payout already released keeps the method it was released under.
          </p>
        </div>
        <span className="chip-brand-solid shrink-0">Active: {PAYOUT_METHOD_LABEL[settings.method]}</span>
      </div>

      <fieldset className="mt-4 space-y-2">
        <legend className="sr-only">Choose the payout method</legend>
        {PAYOUT_METHODS.map((m) => (
          <label key={m} className={`flex cursor-pointer gap-3 rounded-xl border p-3 focus-within:ring-2 focus-within:ring-ring ${choice === m ? "border-primary bg-primary/5" : "border-border"}`}>
            <input type="radio" name="payout-method" value={m} checked={choice === m}
              onChange={() => setChoice(m)} className="mt-1" />
            <span>
              <span className="block text-sm font-bold">{PAYOUT_METHOD_LABEL[m]}{m === settings.method ? " · in use" : ""}</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">{PAYOUT_METHOD_DETAIL[m]}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {choice === "automatic" && !automaticReady && (
        <p role="note" className="mt-3 rounded-xl border border-urgent/40 bg-urgent/10 p-3 text-xs text-foreground">
          <strong>Not connected.</strong> {automaticNotReadyReason} While Automatic is chosen, releasing a payout is refused, so nothing is released that could not be sent.
        </p>
      )}

      <label className="mt-4 block">
        <span className="label">Reason for the change (kept in the audit log)</span>
        <textarea className="input min-h-20" value={reason} onChange={(e) => setReason(e.target.value)}
          placeholder="For example: Route is not available to us yet; paying partners by UPI from the business account." />
      </label>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" className="btn-primary" disabled={busy || choice === settings.method || !reasonOk}
          onClick={() => void post({ method: choice, reason }, `Payout method is now ${PAYOUT_METHOD_LABEL[choice]}.`)}>
          {busy ? "Saving…" : "Use this method"}
        </button>
        {choice !== settings.method && !reasonOk && <span className="text-xs text-muted-foreground">Add a reason of at least five characters.</span>}
      </div>

      <details className="mt-5 rounded-xl border border-border p-3">
        <summary className="cursor-pointer text-sm font-bold">Automatic schedule and hold rules</summary>
        <p className="mt-2 text-xs text-muted-foreground">
          An automatic payout is held while a refund request, a dispute or a recovery case is open, and while the partner has no UPI ID.
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <label>
            <span className="label">Pay</span>
            <select className="input" value={schedule} onChange={(e) => setSchedule(e.target.value as typeof schedule)}>
              <option value="weekly">Every week, on a set day</option>
              <option value="after_class">A number of days after the class</option>
            </select>
          </label>
          {schedule === "weekly" ? (
            <label>
              <span className="label">Day (India time)</span>
              <select className="input" value={weekday} onChange={(e) => setWeekday(Number(e.target.value))}>
                {WEEKDAYS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
              </select>
            </label>
          ) : (
            <label>
              <span className="label">Days after the class</span>
              <input type="number" min={0} max={60} className="input" value={days} onChange={(e) => setDays(Number(e.target.value))} />
            </label>
          )}
        </div>
        <button type="button" className="btn-ghost mt-3 text-sm" disabled={busy || !scheduleChanged || !reasonOk}
          onClick={() => void post({ schedule, weekday, daysAfterClass: days, reason }, "Automatic schedule saved.")}>
          Save schedule
        </button>
        {scheduleChanged && !reasonOk && <span className="ml-2 text-xs text-muted-foreground">Uses the reason above.</span>}
      </details>

      {settings.updatedAt && (
        <p className="mt-3 text-xs text-muted-foreground">
          Last changed {new Date(settings.updatedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" })} IST
          {settings.updatedByName ? ` by ${settings.updatedByName}` : ""}.
        </p>
      )}
      {done && <p role="status" className="mt-3 text-sm text-success">{done}</p>}
      {err && <p role="alert" className="mt-3 text-sm text-destructive">{err}</p>}
    </section>
  );
}
