"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { DoorOpen } from "lucide-react";
import SessionTime from "@/components/common/SessionTime";
import SectionPanel from "@/components/layout/SectionPanel";
import Avatar from "@/components/media/Avatar";
import type { SessionJoinRequest, SessionJoinWindow, JoinWindowMode } from "@/lib/db";

export type EnrichedJoinRequest = SessionJoinRequest & { learnerName: string | null };

function toLocalInputValue(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// Sentence case: these render as chips, never through `capitalize`.
const STATUS_LABEL: Record<EnrichedJoinRequest["status"], string> = {
  pending: "Waiting for your answer",
  approved: "Approved",
  auto_admitted: "Admitted automatically",
  declined: "Declined",
  cancelled: "Cancelled",
};

// Layered on `.chip`, whose size and weight they keep.
const STATUS_BADGE: Record<EnrichedJoinRequest["status"], string> = {
  pending: "border-urgent/40 bg-urgent/10 text-urgent",
  approved: "border-success/40 bg-success/10 text-success",
  auto_admitted: "border-success/40 bg-success/10 text-success",
  declined: "border-destructive/30 bg-destructive/10 text-destructive",
  cancelled: "border-border bg-muted text-foreground",
};

/**
 * 043 — late join windows.
 *
 * ⚠️  OFF DOES NOT HIDE HISTORY. If the window or its requests already
 *     exist (set while the flag was on), they stay visible after it is
 *     switched off — only the ability to open a new one goes away. The
 *     same reasoning as CoMentorPanel: a flag flip must never look like
 *     data vanished.
 */
export default function JoinWindowPanel({
  sessionId,
  scheduledAt,
  timezone,
  window: existingWindow,
  requests,
  enabled,
  photos = {},
}: {
  sessionId: string;
  scheduledAt: string;
  timezone: string;
  window: SessionJoinWindow | null;
  requests: EnrichedJoinRequest[];
  enabled: boolean;
  /** Approved photographs by user id; absent means the lettermark. */
  photos?: Record<string, string>;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [mode, setMode] = useState<JoinWindowMode>(existingWindow?.mode ?? "auto");
  const [opensAt, setOpensAt] = useState(
    existingWindow ? toLocalInputValue(existingWindow.opensAt) : ""
  );
  const [closesAt, setClosesAt] = useState(
    existingWindow ? toLocalInputValue(existingWindow.closesAt) : toLocalInputValue(scheduledAt)
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [decidingId, setDecidingId] = useState<string | null>(null);
  const [declineReason, setDeclineReason] = useState("");

  const pending = requests.filter((r) => r.status === "pending");
  const history = requests
    .filter((r) => r.status !== "pending")
    .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));

  // Nothing configured, nothing requested, nothing to configure → nothing
  // shown. An existing window or a request already made still renders, so a
  // learner waiting on an answer never becomes invisible to the mentor.
  if (!enabled && !existingWindow && requests.length === 0) return null;

  async function save() {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch(`/api/sessions/${sessionId}/join-window`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          mode === "auto"
            ? { mode }
            : {
                mode,
                opensAt: opensAt ? new Date(opensAt).toISOString() : undefined,
                closesAt: closesAt ? new Date(closesAt).toISOString() : undefined,
              }
        ),
      });
      const json = await res.json();
      if (json.ok) {
        setEditing(false);
        router.refresh();
      } else {
        setErr(json.error?.message ?? "Could not save the window.");
      }
    } catch {
      setErr("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  async function decide(requestId: string, decision: "approve" | "decline") {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch(`/api/sessions/${sessionId}/join-requests/decide`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestId,
          decision,
          reason: decision === "decline" ? declineReason.trim() || undefined : undefined,
        }),
      });
      const json = await res.json();
      if (json.ok) {
        setDecidingId(null);
        setDeclineReason("");
        router.refresh();
      } else {
        setErr(json.error?.message ?? "Could not record your decision.");
      }
    } catch {
      setErr("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    /* Not "late join". Somebody joining part-way is usually joining for a
       specific chapter they need, and pays for what remains — that is a
       different request, not a tardy version of the same one.
       9 Oct: a brand panel with its content on a white card. */
    <SectionPanel
      tone="brand"
      icon={DoorOpen}
      title="Joining after the class starts"
      description="Sign-up closes when the class starts. A window reopens it for a time you choose, at the same price."
    >
    <div className="card p-5">
      {existingWindow && !editing && (
        <div className="rounded-xl border border-primary/25 bg-accent p-4 text-accent-foreground">
          <p className="text-sm font-bold">{existingWindow.mode === "auto" ? "Auto" : "Manual"} window</p>
          <p className="mt-1 text-sm">
            Opens <SessionTime utc={existingWindow.opensAt} canonicalTz={timezone} />
          </p>
          <p className="mt-1 text-sm">
            Closes <SessionTime utc={existingWindow.closesAt} canonicalTz={timezone} />
          </p>
          <p className="mt-2 text-sm">
            {existingWindow.mode === "auto"
              ? "Anyone who asks inside this window is let in immediately."
              : "Anyone who asks inside this window waits for your decision below."}
          </p>
          {enabled && (
            <button className="btn-ghost mt-3 text-xs" onClick={() => setEditing(true)}>
              Change window
            </button>
          )}
        </div>
      )}

      {enabled && !existingWindow && !editing && (
        <button className="btn-ghost text-sm" onClick={() => setEditing(true)}>
          Open a join window
        </button>
      )}

      {enabled && editing && (
        // First in the card while editing: the window summary and the
        // open button above are both hidden then.
        <div>
          <div role="radiogroup" aria-label="Window mode" className="grid gap-3 sm:grid-cols-2">
            {(
              [
                { value: "auto" as const, label: "Automatic", desc: "Opens now, closes 30 minutes after the class starts. Nobody needs your approval." },
                { value: "manual" as const, label: "Manual", desc: "You choose the exact open and close times, and approve each person yourself." },
              ]
            ).map((o) => {
              const selected = mode === o.value;
              return (
                <button
                  key={o.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setMode(o.value)}
                  className={`rounded-xl border-2 p-3 text-left transition ${
                    selected ? "border-primary bg-accent text-accent-foreground" : "border-border bg-card hover:border-primary"
                  }`}
                >
                  <span className="text-sm font-bold">{o.label}</span>
                  <span className="mt-1 block text-xs text-muted-foreground">{o.desc}</span>
                </button>
              );
            })}
          </div>

          {mode === "manual" && (
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="jw-opens">Opens</label>
                <input
                  id="jw-opens"
                  type="datetime-local"
                  className="input"
                  value={opensAt}
                  onChange={(e) => setOpensAt(e.target.value)}
                />
              </div>
              <div>
                <label className="label" htmlFor="jw-closes">Closes</label>
                <input
                  id="jw-closes"
                  type="datetime-local"
                  className="input"
                  value={closesAt}
                  onChange={(e) => setClosesAt(e.target.value)}
                />
              </div>
            </div>
          )}

          <div className="mt-4 flex flex-wrap gap-2">
            <button
              className="btn-primary"
              onClick={() => void save()}
              disabled={busy || (mode === "manual" && (!opensAt || !closesAt))}
            >
              {busy ? "Saving…" : existingWindow ? "Update window" : "Open window"}
            </button>
            <button className="btn-ghost" onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </div>
      )}

      {pending.length > 0 && (
        <div className="mt-5 border-t border-border pt-4">
          <p className="text-sm font-bold">
            {pending.length === 1 ? "One request" : `${pending.length} requests`} waiting on you
          </p>
          <ul className="mt-3 space-y-3">
            {pending.map((r) => (
              <li key={r.id} className="rounded-xl border border-urgent/40 bg-urgent/10 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Avatar name={r.learnerName ?? "Learner"} userId={r.learnerId} size="sm" imageUrl={photos[r.learnerId] ?? null} />
                    <span className="text-sm font-bold">{r.learnerName ?? "A learner"}</span>
                  </span>
                  <span className="text-xs text-muted-foreground">
                    asked <SessionTime utc={r.requestedAt} canonicalTz={timezone} />
                  </span>
                </div>
                {decidingId === r.id ? (
                  <div className="mt-3">
                    <label className="label" htmlFor={`decline-reason-${r.id}`}>
                      Reason (shown to them, optional)
                    </label>
                    <textarea
                      id={`decline-reason-${r.id}`}
                      className="input"
                      rows={2}
                      value={declineReason}
                      onChange={(e) => setDeclineReason(e.target.value)}
                    />
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button
                        className="btn-primary text-xs"
                        onClick={() => void decide(r.id, "decline")}
                        disabled={busy}
                      >
                        Confirm decline
                      </button>
                      <button
                        className="btn-ghost text-xs"
                        onClick={() => { setDecidingId(null); setDeclineReason(""); }}
                      >
                        Back
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      className="btn-primary text-xs"
                      onClick={() => void decide(r.id, "approve")}
                      disabled={busy}
                    >
                      Approve
                    </button>
                    <button
                      className="btn-ghost text-xs"
                      onClick={() => setDecidingId(r.id)}
                      disabled={busy}
                    >
                      Decline
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {history.length > 0 && (
        <div className="mt-5 border-t border-border pt-4">
          <p className="eyebrow">Earlier requests</p>
          <ul className="mt-2 divide-y divide-border">
            {history.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="flex min-w-0 items-center gap-2.5">
                  <Avatar name={r.learnerName ?? "Learner"} userId={r.learnerId} size="sm" imageUrl={photos[r.learnerId] ?? null} />
                  <span className="text-sm">{r.learnerName ?? "A learner"}</span>
                </span>
                <span className={`chip ${STATUS_BADGE[r.status]}`}>
                  {STATUS_LABEL[r.status]}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {err && <p role="alert" className="mt-3 text-sm text-destructive">{err}</p>}
    </div>
    </SectionPanel>
  );
}
