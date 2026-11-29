"use client";
import { useId, useState } from "react";
import { useRouter } from "next/navigation";

/**
 * 283. One payout to pay by hand: copy the partner's UPI ID, pay it from the
 * business account, then record the reference here. The amount is prefilled
 * with what the ledger owes; Postgres refuses any other figure, a reference
 * already used, and the partner recording their own payment. Sending the same
 * reference again returns the same record, so a double click records once.
 */
export default function RecordPaymentForm({
  payoutId, owedPaise, vpa, today, held,
}: {
  payoutId: string;
  owedPaise: number;
  vpa: string | null;
  today: string;
  held: boolean;
}) {
  const router = useRouter();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [reference, setReference] = useState("");
  const [rupees, setRupees] = useState((owedPaise / 100).toFixed(2));
  const [paidOn, setPaidOn] = useState(today);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState("");

  async function copy() {
    if (!vpa) return;
    try {
      await navigator.clipboard.writeText(vpa);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setErr("Could not copy. Select the UPI ID and copy it by hand.");
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr("");
    // Rupees typed by a person become integer paise through the string, never float arithmetic (rule 1).
    const m = rupees.trim().match(/^(\d+)(?:\.(\d{1,2}))?$/);
    if (!m) { setErr("Enter the amount in rupees, for example 450 or 450.50."); setBusy(false); return; }
    const amountPaise = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
    try {
      const res = await fetch("/api/admin/payouts/manual", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payoutId, reference, amountPaise, paidOn, note: note || undefined }),
      });
      const json = await res.json();
      if (json.ok) router.refresh();
      else setErr(json.error?.message ?? "Could not record it.");
    } catch {
      setErr("Could not reach the server. Nothing was recorded.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {vpa ? (
          <>
            <span className="text-muted-foreground">UPI ID</span>
            <code className="rounded bg-muted px-2 py-1 font-mono text-sm text-foreground">{vpa}</code>
            <button type="button" className="btn-ghost btn-sm" onClick={() => void copy()} aria-label={`Copy UPI ID ${vpa}`}>
              {copied ? "Copied" : "Copy"}
            </button>
            <span role="status" className="sr-only">{copied ? "UPI ID copied" : ""}</span>
          </>
        ) : (
          <span className="rounded-full border border-urgent/40 bg-urgent/10 px-3 py-1 text-xs font-medium text-foreground">
            Needs the partner&apos;s UPI ID
          </span>
        )}
        {vpa && !open && (
          <button type="button" className="btn-primary btn-sm" onClick={() => setOpen(true)} aria-expanded={open} aria-controls={`${id}-form`}>
            Record payment
          </button>
        )}
      </div>

      {vpa && open && (
        <form id={`${id}-form`} onSubmit={(e) => void submit(e)} className="mt-3 grid gap-3 rounded-xl border border-border p-3 sm:grid-cols-2">
          {held && (
            <p role="note" className="text-xs text-urgent sm:col-span-2">
              This payout is on hold (see above). Record it only if you have already paid it.
            </p>
          )}
          <label>
            <span className="label">UTR or UPI reference</span>
            <input className="input" required value={reference} onChange={(e) => setReference(e.target.value)}
              autoComplete="off" inputMode="text" placeholder="e.g. 427812345678" />
          </label>
          <label>
            <span className="label">Amount paid (₹)</span>
            <input className="input" required value={rupees} onChange={(e) => setRupees(e.target.value)} inputMode="decimal" />
          </label>
          <label>
            <span className="label">Date paid</span>
            <input className="input" type="date" required max={today} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
          </label>
          <label>
            <span className="label">Note (optional)</span>
            <input className="input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
          </label>
          <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
            <button type="submit" className="btn-primary btn-sm" disabled={busy || reference.trim().length < 6}>
              {busy ? "Recording…" : "Record as paid"}
            </button>
            <button type="button" className="btn-ghost btn-sm" onClick={() => setOpen(false)} disabled={busy}>Cancel</button>
          </div>
        </form>
      )}
      {err && <p role="alert" className="mt-2 text-sm text-destructive">{err}</p>}
    </div>
  );
}
