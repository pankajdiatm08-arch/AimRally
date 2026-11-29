"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

import { terms } from "@/config/terminology";
const REASONS = [
  { value: "no_show", label: `The ${terms.partnerLower} did not turn up` },
  { value: "misleading", label: "Not what was described" },
  { value: "harassment", label: "Harassment or abuse" },
  { value: "off_platform", label: "Asked me to pay or talk off the platform" },
  { value: "other", label: "Other" },
];

/**
 * F33 — report a session, and block the mentor.
 *
 * ⚠️  REPORTING AND BLOCKING ARE SEPARATE ACTIONS AND ARE OFFERED
 *     SEPARATELY. A learner who wants out now should not have to wait for
 *     a review to stop seeing someone, and somebody reporting a policy
 *     breach does not necessarily want to sever contact. Bundling them
 *     forces a choice nobody asked for.
 *
 * Kept behind a disclosure rather than shown open: a report control
 * sitting permanently under every session subtly frames the mentor as
 * suspect.
 */
export default function ReportSession({
  sessionId,
  mentorId,
}: {
  sessionId: string;
  mentorId: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [detail, setDetail] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState("");

  async function report() {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch("/api/safety/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          reportedUserId: mentorId,
          reason,
          detail: detail.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (json.ok) {
        setDone("Reported. Someone will look at this — you do not need to chase it.");
        setOpen(false);
        router.refresh();
      } else {
        setErr(json.error?.message ?? "Could not send that report.");
      }
    } catch {
      setErr("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  async function block() {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch("/api/safety/blocks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ blockedUserId: mentorId }),
      });
      const json = await res.json();
      if (json.ok) {
        setDone("Blocked. You will not see their classes and they cannot reach you.");
        router.refresh();
      } else {
        setErr(json.error?.message ?? "Could not block them.");
      }
    } catch {
      setErr("Could not reach the server.");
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
    <section className="mt-8 border-t border-border pt-5">
      {!open ? (
        <div className="flex flex-wrap gap-3">
          <button className="btn-ghost text-sm" onClick={() => setOpen(true)}>
            Report a problem
          </button>
          <button className="btn-ghost text-sm" onClick={() => void block()} disabled={busy}>
            Block this {terms.partnerLower}
          </button>
        </div>
      ) : (
        <div className="card p-5">
          <h2 className="font-bold">Report a problem</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Goes to a reviewer, not to the {terms.partnerLower}. They are not told who
            reported them.
          </p>

          <fieldset className="mt-3">
            <legend className="label">What happened?</legend>
            <div className="mt-1 space-y-1">
              {REASONS.map((r) => (
                <label key={r.value} className="flex items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="reason"
                    value={r.value}
                    checked={reason === r.value}
                    onChange={() => setReason(r.value)}
                  />
                  {r.label}
                </label>
              ))}
            </div>
          </fieldset>

          <div className="mt-3">
            <label className="label" htmlFor="detail">Anything else? (optional)</label>
            <textarea
              id="detail"
              className="input min-h-20"
              value={detail}
              maxLength={2000}
              onChange={(e) => setDetail(e.target.value)}
            />
          </div>

          <div className="mt-3 flex gap-2">
            <button
              className="btn-primary text-sm"
              onClick={() => void report()}
              disabled={busy || !reason}
            >
              {busy ? "Sending…" : "Send report"}
            </button>
            <button className="btn-ghost text-sm" onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {err && <p role="alert" className="mt-3 text-sm text-destructive">{err}</p>}
    </section>
  );
}
