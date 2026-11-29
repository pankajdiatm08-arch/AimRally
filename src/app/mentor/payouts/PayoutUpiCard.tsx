"use client";

import { FormEvent, useId, useState } from "react";
import { useRouter } from "next/navigation";
import { normaliseVpa, payoutRefusalCopy, upiKind, vpaRefusal } from "@/lib/payments/payoutMethods";

type Envelope<T> = { ok: true; data: T } | { ok: false; error?: { message?: string } };

const KIND_LABEL = { upi_id: "UPI ID", upi_number: "UPI number" } as const;

/** The refusal as a sentence, or null when the value is acceptable. */
function problemWith(raw: string): string | null {
  const refusal = vpaRefusal(raw);
  if (!refusal) return null;
  return payoutRefusalCopy(refusal) ?? "Check the UPI ID or mobile number and try again.";
}

/**
 * 283/286 — where a partner is paid when payouts are made by UPI. Part of
 * Getting paid, not a page of its own: one field, checked as it is typed,
 * showing exactly what will be saved before it is.
 *
 * ⚠️  RULE 9. A UPI ID or UPI number only. The same `vpaRefusal` runs here,
 *     in Zod and in the mock; Postgres (`set_my_payout_upi`) is the
 *     authority and refuses a bank account number, an IFSC-carrying VPA or a
 *     PAN whatever this screen lets through.
 */
export default function PayoutUpiCard({ saved, usedNow }: { saved: string | null; usedNow: boolean }) {
  const router = useRouter();
  const id = useId();
  const [editing, setEditing] = useState(saved === null);
  const [value, setValue] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);

  const problem = value.trim() === "" ? null : problemWith(value);
  const showProblem = touched && problem !== null;
  const ready = value.trim() !== "" && problem === null;
  const willSave = ready ? normaliseVpa(value) : null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTouched(true);
    if (!ready || busy) return;
    setBusy(true);
    setServerError(null);
    const response = await fetch("/api/mentor/payout-upi", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ vpa: value }),
    }).catch(() => null);
    const body = response ? ((await response.json().catch(() => null)) as Envelope<{ vpa: string; changed: boolean }> | null) : null;
    setBusy(false);
    if (!response?.ok || !body?.ok) {
      setServerError((body && !body.ok && body.error?.message) || "Could not save. Nothing was changed; try again.");
      return;
    }
    setSavedNote(body.data.changed ? "Saved. Future payouts by UPI go here." : "That is already the one on record.");
    setEditing(false);
    setValue("");
    setTouched(false);
    router.refresh();
  }

  const usage = usedNow
    ? "Payouts are made by UPI at the moment, so this is where your money is sent."
    : "Payouts reach you through your payout account at the moment. If we pay you by UPI instead, it goes here.";

  if (!editing && saved !== null) {
    return (
      <div className="card p-4">
        <p className="text-xs font-semibold text-muted-foreground">{KIND_LABEL[upiKind(saved)]}</p>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-3">
          <p className="break-words font-semibold text-foreground" data-payout-upi>{saved}</p>
          <button type="button" className="btn-secondary btn-sm" onClick={() => { setEditing(true); setSavedNote(null); }}>
            Change
          </button>
        </div>
        <p className="mt-2 text-sm text-muted-foreground">{usage}</p>
        {savedNote && <p role="status" className="notice-success mt-3 text-sm">{savedNote}</p>}
      </div>
    );
  }

  return (
    <form onSubmit={submit} noValidate className="card space-y-3 p-4">
      <div>
        <label className="label" htmlFor={`${id}-upi`}>UPI ID or mobile number</label>
        <input
          id={`${id}-upi`}
          name="vpa"
          className="input"
          value={value}
          onChange={(e) => { setValue(e.target.value); setServerError(null); }}
          onBlur={() => setTouched(true)}
          // Never a plausible number or VPA: either may belong to a real person
          // (the sign-up and phone sign-in convention).
          placeholder="e.g. yourname@okaxis or 00000 00000"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={160}
          aria-invalid={showProblem || serverError !== null}
          aria-describedby={`${id}-help${showProblem || serverError ? ` ${id}-error` : ""}`}
        />
        <p id={`${id}-help`} className="mt-1 text-xs text-muted-foreground">
          The UPI ID shown in your UPI app, or the mobile number linked to it. Never your bank account number or PAN.
        </p>
      </div>

      {(showProblem || serverError) && (
        <p id={`${id}-error`} role="alert" className="text-sm text-destructive">{serverError ?? problem}</p>
      )}

      {willSave && !serverError && (
        <p className="notice-info text-sm" aria-live="polite">
          We will pay the {KIND_LABEL[upiKind(willSave)]} <strong className="break-words">{willSave}</strong>.
          Check it carefully: money sent to the wrong UPI cannot always be brought back.
        </p>
      )}

      <p className="text-sm text-muted-foreground">{usage}</p>

      <div className="flex flex-wrap gap-2">
        <button className="btn-primary" disabled={busy || (touched && !ready)}>
          {busy ? "Saving…" : saved === null ? "Save UPI" : "Save new UPI"}
        </button>
        {saved !== null && (
          <button type="button" className="btn-ghost" onClick={() => { setEditing(false); setValue(""); setTouched(false); setServerError(null); }}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
