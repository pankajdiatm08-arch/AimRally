"use client";
/**
 * "Call in app" — starts a call and hands it to the host in the shell.
 *
 * The button only ever sends the class id (and, on the partner side, one of
 * the learners the server itself listed). Postgres re-derives the whole
 * relationship, so a tampered id gets the same refusal as a stranger.
 *
 * A double tap is harmless twice over: the button disables while the request
 * is out, and the server answers a second start with the call already
 * ringing.
 */
import { useState } from "react";
import { Phone } from "lucide-react";
import { callApi } from "./callApi";
import { attachCall, hostPresent } from "./events";

export default function CallButton(props: {
  sessionId: string;
  calleeId: string | null;
  label: string;
  /** The accessible name — includes who is being called. */
  ariaLabel: string;
  variant?: "primary" | "ghost";
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    if (busy) return;
    if (!hostPresent()) {
      setError("Calls aren't available on this page right now.");
      return;
    }
    setBusy(true);
    setError(null);
    const res = await callApi.start(props.sessionId, props.calleeId);
    setBusy(false);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    attachCall(res.data);
  }

  return (
    <div className="min-w-0">
      <button
        type="button"
        onClick={() => void start()}
        disabled={busy}
        aria-label={props.ariaLabel}
        data-in-app-call-button=""
        className={`${props.variant === "ghost" ? "btn-ghost" : "btn-primary"} min-h-11 w-full whitespace-normal text-left sm:w-auto`}
      >
        <Phone className="h-4 w-4 shrink-0" aria-hidden />
        <span>{busy ? "Calling…" : props.label}</span>
      </button>
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
