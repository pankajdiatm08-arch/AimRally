"use client";
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  START RECORDING — THE CONTROL, AND THE NOTICE EVERYBODY SEES
 * ═══════════════════════════════════════════════════════════════════════
 *  202. The class owner, an accepted co-teacher or an accepted replacement
 *  partner can start and stop. Anybody else in the room can ask, and the
 *  owner can allow it.
 *
 *  ⚠️  THE NOTICE IS FOR EVERYONE; THE BUTTON IS NOT. A recording nobody
 *      was told about is the failure that matters here, so the "recording
 *      is on, started by X" banner renders for every participant while the
 *      control renders only for people `can_start_recording` allows. The
 *      server decides both — `canStart` and `canGrant` come from the RPC,
 *      never from a role guessed in the browser.
 *
 *  ⚠️  IT SAYS WHEN THE PROVIDER CANNOT CAPTURE, IN PLAIN WORDS. With
 *      `LIVE_PROVIDER=jitsi` there is no server-side recorder, so pressing
 *      Start records the DECISION and nothing else. Letting the button
 *      imply a file is being written would be the precise thing
 *      `index.ts:186` refuses to do — and the person who would discover it
 *      is the partner, afterwards, with no recording to give anybody.
 *
 *  ⚠️  NO OPTIMISTIC STATE. Every action re-reads from the server rather
 *      than flipping a local boolean. `FollowButton` flipped to
 *      "Following" while the service silently refused, and a recording
 *      indicator that lies is worse than one that is slow.
 */
import { useCallback, useEffect, useState } from "react";
import { Circle, Square } from "lucide-react";

type Pending = { userId: string; name: string; reason: string | null };
type State = {
  recording: boolean;
  startedByName: string | null;
  startedAt: string | null;
  providerCanRecord: boolean;
  canStart: boolean;
  canGrant: boolean;
  pendingRequests: Pending[];
};

export default function RecordingControl({ sessionId }: { sessionId: string }) {
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const route = `/api/sessions/${sessionId}/live/recording`;

  const load = useCallback(async () => {
    try {
      const res = await fetch(route, { cache: "no-store" });
      const json = await res.json();
      /*
       * A disabled feature renders nothing at all, rather than a dead
       * button — the rule `probe:flag-ui` exists to enforce.
       */
      setState(json.ok ? (json.data as State) : null);
    } catch {
      setState(null);
    }
  }, [route]);

  useEffect(() => { void load(); }, [load]);

  async function send(body: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(route, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!json.ok) setError(json.error?.message ?? "That did not work.");
      await load();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  if (!state) return null;

  return (
    <div className="mt-4 space-y-3">
      {/* The notice. Everyone sees this. */}
      {state.recording && (
        <div role="status" className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm">
          <p className="flex items-center gap-2 font-bold text-destructive">
            <Circle aria-hidden className="h-3 w-3 fill-current" />
            Recording{state.startedByName ? ` — started by ${state.startedByName}` : ""}
          </p>
          {/*
            Said to EVERYBODY, not just the person who pressed Start,
            because this is the sentence that stops a recording being a
            surprise afterwards.
          */}
          {!state.providerCanRecord && (
            <p className="mt-1 text-xs text-muted-foreground">
              This class is being recorded by the {state.startedByName ? "person who started it" : "partner"} on
              their own device — the video platform in use here does not record
              centrally. The file appears once they upload it.
            </p>
          )}
        </div>
      )}

      {state.canStart && (
        <div className="flex flex-wrap items-center gap-2">
          {state.recording ? (
            <button
              type="button"
              className="btn-ghost inline-flex items-center gap-2 text-sm"
              disabled={busy}
              onClick={() => void send({ action: "stop" })}
            >
              <Square aria-hidden className="h-3.5 w-3.5" />
              Stop recording
            </button>
          ) : (
            <button
              type="button"
              className="btn-primary inline-flex items-center gap-2 text-sm"
              disabled={busy}
              onClick={() => void send({ action: "start" })}
            >
              <Circle aria-hidden className="h-3.5 w-3.5 fill-current" />
              Start recording
            </button>
          )}
          {!state.recording && !state.providerCanRecord && (
            <span className="text-xs text-muted-foreground">
              Record on your own device; this tells the class it is happening.
            </span>
          )}
        </div>
      )}

      {/* Somebody who cannot start may ask the owner. */}
      {!state.canStart && !state.canGrant && (
        <button
          type="button"
          className="btn-ghost text-sm"
          disabled={busy}
          onClick={() => void send({ action: "request" })}
        >
          Ask to record this class
        </button>
      )}

      {/* The owner sees who asked, and can allow them. */}
      {state.canGrant && state.pendingRequests.length > 0 && (
        <div className="card p-3">
          <p className="text-xs font-medium">Asked to record</p>
          <ul className="mt-2 space-y-2">
            {state.pendingRequests.map((r) => (
              <li key={r.userId} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>
                  {r.name}
                  {r.reason && <span className="text-muted-foreground"> — {r.reason}</span>}
                </span>
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  disabled={busy}
                  onClick={() => void send({ action: "grant", userId: r.userId })}
                >
                  Allow
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
