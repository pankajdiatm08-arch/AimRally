"use client";
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE IN-APP CALL HOST — one per tab, in the signed-in shell
 * ═══════════════════════════════════════════════════════════════════════
 *  Mounted by the root layout ONLY when somebody is signed in AND
 *  `enableInAppCalls` is on for them. With the flag off it is not rendered
 *  at all, so nothing polls and nothing is drawn.
 *
 *  It shows three things, docked bottom-right (full-width on a phone):
 *    · the incoming-call banner, with Accept and Decline;
 *    · the call panel — calling, ringing, connecting, connected with a
 *      timer, mute and hang up;
 *    · how a call ended, in plain words.
 *
 *  ⚠️  HONEST ABOUT THE LIMITS. There is no push: a call reaches somebody
 *      only while they have the app open, and the panel says so while it
 *      rings. Nothing is recorded, and that is said on the live call too.
 *
 *  ⚠️  NOT ON CHECKOUT, SEARCH, DISCOVER OR THE LIVE ROOM. On those routes
 *      the watcher stops and no banner appears. A call already in progress
 *      keeps its panel, because hiding the hang-up button of a live call
 *      would be worse than showing it.
 *
 *  Accessibility: the panel is a labelled region with a polite live status,
 *  the incoming banner announces itself assertively without stealing focus,
 *  every control is a real button with a name and a 44px target, and focus
 *  moves to the next action only after the person's own click.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { Mic, MicOff, Phone, PhoneIncoming, PhoneOff, X } from "lucide-react";
import { useBrand } from "@/components/branding/BrandingProvider";
import { useTerms } from "@/components/terminology/TerminologyProvider";
import { endMessage } from "@/lib/calls/messages";
import { formatDuration, phaseOf } from "@/lib/calls/stateMachine";
import type { CallView } from "@/lib/calls/types";
import { CallController, IDLE_SNAPSHOT, type HostSnapshot } from "./callController";
import { CALL_ATTACH_EVENT, CALL_HOST_ID, type CallAttachDetail } from "./events";

import { callsSuppressedOn } from "./suppression";

/** Routes calls stay out of entirely — the rule lives in `./suppression`. */
export { callsSuppressedOn };

const getServerSnapshot = (): HostSnapshot => IDLE_SNAPSHOT;

function newTabId(): string {
  const raw = typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  return raw.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 48).padEnd(12, "0");
}

export default function InAppCallHost() {
  const brand = useBrand();
  const terms = useTerms();
  const pathname = usePathname();
  const audioRef = useRef<HTMLAudioElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);
  const focusNext = useRef(false);

  const [controller] = useState(() => new CallController({
    tabId: newTabId(),
    onRemoteStream: (stream) => {
      const audio = audioRef.current;
      if (!audio) return;
      audio.srcObject = stream;
      if (stream) void audio.play().catch(() => undefined);
    },
  }));

  const snap = useSyncExternalStore(controller.subscribe, controller.getSnapshot, getServerSnapshot);

  useEffect(() => {
    controller.start();
    return () => controller.stop();
  }, [controller]);

  useEffect(() => {
    controller.setSuppressed(callsSuppressedOn(pathname));
  }, [controller, pathname]);

  useEffect(() => {
    const onAttach = (event: Event) => {
      const detail = (event as CustomEvent<CallAttachDetail>).detail;
      if (!detail?.call) return;
      focusNext.current = true;
      controller.attach(detail);
    };
    window.addEventListener(CALL_ATTACH_EVENT, onAttach);
    return () => window.removeEventListener(CALL_ATTACH_EVENT, onAttach);
  }, [controller]);

  // Move focus only as the result of the person's own action (a call they
  // placed, accepted or ended) — never when a call simply arrives.
  const phaseKey = `${snap.mode}:${snap.call?.status ?? ""}`;
  useEffect(() => {
    if (!focusNext.current) return;
    focusNext.current = false;
    primaryRef.current?.focus();
  }, [phaseKey]);

  const act = (fn: () => unknown) => () => {
    focusNext.current = true;
    void fn();
  };

  const call = snap.call;
  const name = (c: CallView) => c.otherName ?? (c.mySide === "learner" ? `Your ${terms.partner}` : "A learner");
  const copy = { brandName: brand.name, partner: terms.partner };

  return (
    <div
      id={CALL_HOST_ID}
      data-call-host-mode={snap.mode}
      // Above the iPhone home indicator: the bottom inset is added to the
      // dock's offset, so Accept / Hang up never sit in the system gesture
      // zone (S5 #116; env() is 0 everywhere else, so nothing else moves).
      className="pointer-events-none fixed inset-x-2 bottom-[calc(0.5rem+env(safe-area-inset-bottom))] z-[70] flex flex-col items-stretch gap-2 print:hidden sm:inset-x-auto sm:bottom-4 sm:right-4 sm:w-96"
    >
      {snap.notice && (
        <div role="status" className="pointer-events-auto card-raised flex items-start justify-between gap-3 p-3 text-sm">
          <p>{snap.notice}</p>
          <button
            type="button"
            onClick={() => controller.dismiss()}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-input hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
            aria-label="Dismiss message"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
      )}

      {snap.mode === "incoming" && call && (
        <section
          aria-labelledby="incoming-call-title"
          data-incoming-call-id={call.id}
          data-call-status={call.status}
          className="pointer-events-auto card-raised p-4"
        >
          <p className="sr-only" aria-live="assertive">Incoming in-app call from {name(call)}</p>
          <div className="flex items-start gap-3">
            <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary" aria-hidden>
              <PhoneIncoming className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <p className="eyebrow">Incoming call</p>
              <h2 id="incoming-call-title" className="mt-0.5 break-words text-base font-bold">{name(call)} is calling</h2>
              <p className="mt-1 break-words text-xs text-muted-foreground">
                About {call.sessionTitle}. In-app call — neither number is shared.
              </p>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={act(() => controller.accept())}
              disabled={snap.busy}
              className="btn-primary min-h-11 flex-1"
              aria-label={`Accept call from ${name(call)}`}
            >
              <Phone className="h-4 w-4" aria-hidden /> Accept
            </button>
            <button
              type="button"
              onClick={() => controller.decline()}
              disabled={snap.busy}
              className="btn-ghost min-h-11 flex-1"
              aria-label={`Decline call from ${name(call)}`}
            >
              <PhoneOff className="h-4 w-4" aria-hidden /> Decline
            </button>
          </div>
        </section>
      )}

      {snap.mode === "active" && call && (
        <ActivePanel
          snap={snap}
          call={call}
          name={name(call)}
          brandName={brand.name}
          primaryRef={primaryRef}
          onMute={() => controller.toggleMute()}
          onHangUp={act(() => controller.hangUp("hangup"))}
        />
      )}

      {snap.mode === "over" && call && (
        <OverPanel
          call={call}
          note={snap.overNote}
          copy={copy}
          primaryRef={primaryRef}
          onClose={() => controller.dismiss()}
        />
      )}

      {/* The other person's voice. `srcObject`, never a URL — nothing is stored or fetched. */}
      <audio ref={audioRef} autoPlay playsInline className="hidden" />
    </div>
  );
}

function ActivePanel(props: {
  snap: HostSnapshot;
  call: CallView;
  name: string;
  brandName: string;
  primaryRef: React.RefObject<HTMLButtonElement>;
  onMute: () => void;
  onHangUp: () => void;
}) {
  const { snap, call, name, brandName, primaryRef } = props;
  const phase = phaseOf(call.status, call.myRole);
  const elapsed = call.connectedAt
    ? Math.max(0, Math.floor((snap.serverNowMs - Date.parse(call.connectedAt)) / 1000))
    : 0;

  const title =
    phase === "connected" ? `Connected for ${formatDuration(elapsed)}`
      : phase === "connecting" ? "Connecting…"
        : phase === "ringing" ? "Ringing…"
          : "Calling…";
  const detail =
    phase === "connected" ? "Not recorded. Neither number is shared."
      : phase === "connecting" ? "Setting up a direct, private line."
        : phase === "ringing" ? `${name} has ${brandName} open. Waiting for them to answer.`
          : `${name} only sees this if they have ${brandName} open right now — nothing is sent to their phone.`;
  const live = phase === "connected" || phase === "connecting";

  return (
    <section
      aria-label={`In-app call with ${name}`}
      data-call-id={call.id}
      data-call-status={call.status}
      data-call-phase={phase}
      data-engine-state={snap.engine}
      className="pointer-events-auto card-raised p-4"
    >
      <p className="eyebrow">In-app call: {call.sessionTitle}</p>
      <h2 className="mt-0.5 break-words text-base font-bold">{name}</h2>
      <p className="mt-1 text-sm font-semibold" aria-live="polite">
        {phase === "connected" ? "Connected" : title}
      </p>
      {phase === "connected" && (
        <p className="text-2xl font-bold tabular-nums" aria-hidden data-call-timer="">
          {formatDuration(elapsed)}
        </p>
      )}
      <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
      {/* The mute toggle keeps one name; `aria-pressed` carries the state. */}
      <div className="mt-3 flex flex-wrap gap-2">
        {live && (
          <button
            type="button"
            onClick={props.onMute}
            aria-pressed={snap.muted}
            className={`btn-ghost min-h-11 flex-1 ${snap.muted ? "bg-muted" : ""}`}
          >
            {snap.muted ? <MicOff className="h-4 w-4" aria-hidden /> : <Mic className="h-4 w-4" aria-hidden />} Mute
          </button>
        )}
        <button
          ref={primaryRef}
          type="button"
          onClick={props.onHangUp}
          disabled={snap.busy}
          className="btn-danger min-h-11 flex-1"
          aria-label={live ? "Hang up" : "Cancel call"}
        >
          <PhoneOff className="h-4 w-4" aria-hidden /> {live ? "Hang up" : "Cancel"}
        </button>
      </div>
    </section>
  );
}

function OverPanel(props: {
  call: CallView;
  note: string | null;
  copy: { brandName: string; partner: string };
  primaryRef: React.RefObject<HTMLButtonElement>;
  onClose: () => void;
}) {
  const { call, note } = props;
  const message = endMessage(call, props.copy);
  return (
    <section
      aria-label="Call finished"
      data-call-id={call.id}
      data-call-status={call.status}
      data-call-phase="over"
      data-call-duration={call.durationSeconds ?? ""}
      className="pointer-events-auto card-raised p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0" role="status">
          <p className="eyebrow">In-app call</p>
          <h2 className="mt-0.5 break-words text-base font-bold">{note ?? message.title}</h2>
          {!note && message.detail && <p className="mt-1 text-sm text-muted-foreground">{message.detail}</p>}
        </div>
        <button
          ref={props.primaryRef}
          type="button"
          onClick={props.onClose}
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-input hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          aria-label="Close"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>
    </section>
  );
}
