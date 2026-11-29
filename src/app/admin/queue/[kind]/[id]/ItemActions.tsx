"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

type Action = { value: string; label: string };

/**
 * The one or two actions that apply to a queue item, and a reason that is
 * always required.
 *
 * ⚠️  A REASON IS NOT A FORMALITY on any of these paths. It is what the
 *     other side reads, what an audit row carries, and what somebody
 *     reconstructing the decision has to work from six months later. So the
 *     button stays disabled until there is one, with a minimum length that
 *     rules out "ok".
 *
 * ⚠️  THE DECISION IS CONFIRMED, not one click. Every action here either
 *     moves money or holds it, and none is reversible by the same screen.
 */
export default function ItemActions({
  kind,
  id,
  actions,
  reasonMinLength,
  reasonHint,
}: {
  kind: "dispute" | "chargeback" | "recovery_case" | "discrepancy";
  id: string;
  actions: Action[];
  reasonMinLength: number;
  reasonHint: string;
}) {
  const router = useRouter();
  const [choice, setChoice] = useState(actions.length === 1 ? actions[0]!.value : "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState("");

  async function submit() {
    setBusy(true);
    setErr("");

    // One endpoint per kind rather than a generic "resolve" that takes a
    // kind: each has different validation and a different audit action, and
    // a switch on a string is where those get mixed up.
    const routes: Record<typeof kind, { url: string; body: Record<string, unknown> }> = {
      dispute: {
        url: "/api/admin/disputes",
        body: { disputeId: id, direction: choice, reason: reason.trim() },
      },
      chargeback: {
        url: "/api/admin/chargebacks",
        body: { chargebackId: id, note: reason.trim() },
      },
      recovery_case: {
        url: "/api/admin/recovery",
        body: { caseId: id, outcome: choice, note: reason.trim() },
      },
      discrepancy: {
        url: "/api/admin/reconciliation",
        body: { id, resolution: reason.trim() },
      },
    };

    const route = routes[kind];

    try {
      const res = await fetch(route.url, {
        method: kind === "chargeback" ? "PATCH" : kind === "discrepancy" ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(route.body),
      });
      const json = await res.json();

      if (json.ok) {
        setDone("Recorded. The queue has been updated.");
        router.refresh();
      } else {
        // SCOPE_REQUIRED and SEPARATION_OF_DUTIES both arrive here with
        // their own sentence — a generic failure would send somebody to the
        // wrong person.
        setErr(json.error?.message ?? "Could not record that. Nothing has changed.");
      }
    } catch {
      setErr("Could not reach the server. Nothing has changed.");
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <p role="status" className="mt-6 rounded-xl border border-success/30 bg-success/10 p-4 text-sm text-success">
        {done}
      </p>
    );
  }

  return (
    <section className="card mt-8 p-5">
      <h2 className="font-bold">Decide</h2>

      {actions.length > 1 && (
        <fieldset className="mt-3">
          <legend className="label">What is the outcome?</legend>
          <div className="mt-1 space-y-1">
            {actions.map((a) => (
              <label key={a.value} className="flex items-start gap-2 text-sm">
                <input
                  type="radio"
                  name="outcome"
                  className="mt-1"
                  value={a.value}
                  checked={choice === a.value}
                  onChange={() => setChoice(a.value)}
                />
                {a.label}
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <div className="mt-4">
        <label className="label" htmlFor="reason">Reason</label>
        <textarea
          id="reason"
          className="input min-h-24"
          value={reason}
          maxLength={2000}
          onChange={(e) => setReason(e.target.value)}
        />
        <p className="mt-1 text-xs text-muted-foreground">
          {/* 273: resolve_discrepancy also needs five words (MIN_RESOLUTION_WORDS,
              lib/api/validation.ts, not imported: it would pull server code into the client). */}
          {reasonHint} Minimum {reasonMinLength} characters
          {kind === "discrepancy" ? " and five words" : ""}.
        </p>
      </div>

      <button
        className="btn-primary mt-4"
        onClick={() => void submit()}
        disabled={busy || !choice || reason.trim().length < reasonMinLength}
      >
        {busy ? "Recording…" : actions.length === 1 ? actions[0]!.label : "Record this decision"}
      </button>

      {err && <p role="alert" className="mt-3 text-sm text-destructive">{err}</p>}
    </section>
  );
}
