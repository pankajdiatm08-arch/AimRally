"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type Vertical = { key: string; label: string };

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  CHANGING WHAT A LEARNER AGREED TO — staff only
 * ═══════════════════════════════════════════════════════════════════════
 *  The other half of migration 144. Subject and price are terms somebody
 *  decided on, so they are not on the owner's own edit form; they change
 *  here, with a written reason, and the server refuses once a seat is paid.
 *
 *  ⚠️  THE WARNING IS THE FEATURE. An admin repricing a class is one click
 *      from changing what unpaid learners will be charged, and the count of
 *      who is affected is the single most useful thing to show BEFORE the
 *      button, not after. Everything below is arranged so the consequence
 *      is read first.
 *
 *  ⚠️  RUPEES IN, PAISE OUT. The operator thinks in rupees; the database
 *      stores integer paise (rule 1). One conversion, at the boundary,
 *      with `Math.round` — `parseFloat("499.99") * 100` is 49998.999… and
 *      a truncating cast would quietly lose a paisa on every edit.
 */
export default function TermsEditor({
  kind,
  id,
  currentVertical,
  currentPaise,
  verticals,
  seatsHeld,
}: {
  kind: "session" | "campaign";
  id: string;
  currentVertical: string;
  currentPaise: number;
  verticals: Vertical[];
  /** Unpaid seats or members who would see the new figure. */
  seatsHeld: number;
}) {
  const router = useRouter();
  const [vertical, setVertical] = useState(currentVertical);
  const [rupees, setRupees] = useState((currentPaise / 100).toString());
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState("");

  const endpoint = kind === "session" ? `/api/sessions/${id}` : `/api/campaigns/${id}`;
  const priceField = kind === "session" ? "pricePaise" : "perLearnerPaise";
  const changed = vertical !== currentVertical || rupees !== (currentPaise / 100).toString();

  async function save() {
    setBusy(true); setErr(""); setDone("");
    try {
      const parsed = Number(rupees);
      if (!Number.isFinite(parsed) || parsed < 0) throw new Error("Enter a price of zero or more.");

      const res = await fetch(endpoint, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vertical: vertical === currentVertical ? null : vertical,
          [priceField]: Math.round(parsed * 100),
          reason,
        }),
      });
      const json = await res.json();
      // Surfaced verbatim: the server distinguishes "3 seat(s) are already
      // paid; cancel and refund instead" from a scope or reason failure,
      // and an admin needs to know which of those they are looking at.
      if (!json.ok) throw new Error(json.error?.message ?? "Could not apply the change.");

      const affected = Number(json.data?.seatsAffected ?? json.data?.membersAffected ?? 0);
      setDone(affected > 0
        ? `Applied. ${affected} unpaid ${affected === 1 ? "holder" : "holders"} will see the new terms.`
        : "Applied. Nobody was holding a place.");
      setReason("");
      router.refresh();
    } catch (reason_) {
      setErr(reason_ instanceof Error ? reason_.message : "Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card space-y-4 border-urgent/40 bg-urgent/5 p-5">
      <div>
        <p className="eyebrow">Staff only</p>
        <h2 className="mt-1 text-lg font-bold">Change the subject or price</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          This is what a learner decided on, so it is recorded with your
          reason. Once anybody has paid, it cannot be changed here at all —
          cancel and refund instead, so they can choose again.
        </p>
      </div>

      {seatsHeld > 0 && (
        <p className="rounded-xl border border-urgent/40 bg-urgent/10 p-3 text-sm font-semibold text-amber-950">
          {seatsHeld} {seatsHeld === 1 ? "person is" : "people are"} holding a place without paying yet.
          They will see whatever you set here.
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="terms-vertical">Subject</label>
          <select id="terms-vertical" className="input" value={vertical}
                  onChange={(e) => setVertical(e.target.value)}>
            {verticals.map((v) => <option key={v.key} value={v.key}>{v.label}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="terms-price">
            {kind === "session" ? "Price" : "Per learner"} (₹)
          </label>
          <input id="terms-price" className="input" type="number" min="0" step="1"
                 value={rupees} onChange={(e) => setRupees(e.target.value)} />
        </div>
      </div>

      <div>
        <label className="label" htmlFor="terms-reason">Why (recorded permanently)</label>
        <textarea id="terms-reason" className="input min-h-20" maxLength={500}
                  value={reason} onChange={(e) => setReason(e.target.value)}
                  placeholder="Example: partner filed this under the wrong exam at creation and asked support to correct it." />
        <p className="mt-1 text-xs text-muted-foreground">
          {reason.trim().length} / 10 minimum
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn-primary" onClick={() => void save()}
                disabled={busy || reason.trim().length < 10 || !changed}>
          {busy ? "Applying…" : "Apply change"}
        </button>
        {!changed && <p className="text-xs text-muted-foreground">Nothing changed yet.</p>}
        {changed && reason.trim().length < 10 && (
          <p className="text-xs text-muted-foreground">A reason of at least 10 characters is required.</p>
        )}
        {done && <p className="text-sm text-success">{done}</p>}
        {err && <p role="alert" className="text-sm text-destructive">{err}</p>}
      </div>
    </section>
  );
}
