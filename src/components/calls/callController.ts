/**
 * The in-app call host's state and loops, outside React.
 *
 * One controller per tab, owned by `InAppCallHost` in the signed-in shell.
 * It runs two polling loops (there is no push and no Realtime):
 *
 *   · the WATCHER — `GET /api/calls/incoming` every few seconds while the
 *     tab has nothing on, slower when the tab is hidden, never on the routes
 *     calls stay out of, and never again once the server says calls are off;
 *   · the CALL loop — `GET /api/calls/:id` while a call is ringing or live,
 *     fast during setup (signalling rides on it), slower once connected
 *     (it is then the heartbeat and the hang-up detector).
 *
 * React reads it through `useSyncExternalStore`, so the loops never see a
 * stale closure: every decision reads `this.snap`, the one current state.
 */
import { isTerminal } from "@/lib/calls/stateMachine";
import type { CallView, ClientEndReason, IceServer } from "@/lib/calls/types";
import type { ApiResult } from "./callApi";
import { callApi as defaultApi, endOnUnload } from "./callApi";
import { CallEngine, type EngineOptions, type EngineState } from "./callEngine";
import { claimCallOwnership, releaseCallOwnership, type CallAttachDetail } from "./events";
import { startRingtone } from "./ringtone";

export const WATCH_VISIBLE_MS = 5_000;
export const WATCH_HIDDEN_MS = 15_000;
const WATCH_RETRY_MS = 20_000;
const RING_POLL_MS = 2_000;
const SETUP_POLL_MS = 1_200;
const LIVE_POLL_MS = 3_000;
const SUMMARY_MS = 20_000;
const WARN_BEFORE_END_SECONDS = 60;

export const MIC_BLOCKED = "Allow microphone access in your browser to make in-app calls.";
export const ANSWERED_ELSEWHERE = "Answered on another tab or device.";

export type HostMode = "idle" | "incoming" | "active" | "over";

export type HostSnapshot = {
  mode: HostMode;
  call: CallView | null;
  engine: EngineState;
  muted: boolean;
  /** A short message not tied to the call panel (answered elsewhere, one minute left). */
  notice: string | null;
  /** Replaces the usual end message when we know better (the microphone was blocked). */
  overNote: string | null;
  /** The server's clock as of the last tick — drives the call timer. */
  serverNowMs: number;
  /** True while an accept/decline/hang-up request is in flight, so buttons disable. */
  busy: boolean;
};

export const IDLE_SNAPSHOT: HostSnapshot = {
  mode: "idle", call: null, engine: "idle", muted: false,
  notice: null, overNote: null, serverNowMs: 0, busy: false,
};

type Api = typeof defaultApi;

export type ControllerDeps = {
  tabId: string;
  onRemoteStream: (stream: MediaStream | null) => void;
  api?: Api;
  createEngine?: (opts: EngineOptions) => CallEngine;
};

type Timer = ReturnType<typeof setTimeout>;

export class CallController {
  private snap: HostSnapshot = IDLE_SNAPSHOT;
  private listeners = new Set<() => void>();
  private readonly api: Api;
  private started = false;
  private suppressed = false;
  private disabled = false;
  private visible = true;

  private watchTimer: Timer | null = null;
  private callTimer: Timer | null = null;
  private clockTimer: ReturnType<typeof setInterval> | null = null;
  private summaryTimer: Timer | null = null;

  private engine: CallEngine | null = null;
  private iceServers: IceServer[] = [];
  private since = 0;
  private connectedReported = false;
  private warned = false;
  private finishing: string | null = null;
  private skewMs = 0;
  private stopRing: (() => void) | null = null;
  private ringTitle: string | null = null;
  private originalTitle: string | null = null;
  private dismissed = new Set<string>();

  constructor(private readonly deps: ControllerDeps) {
    this.api = deps.api ?? defaultApi;
  }

  /* ── React plumbing ─────────────────────────────────────────────────── */

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): HostSnapshot => this.snap;

  private set(patch: Partial<HostSnapshot>): void {
    this.snap = { ...this.snap, ...patch };
    for (const listener of this.listeners) listener();
  }

  /* ── lifecycle ──────────────────────────────────────────────────────── */

  start(): void {
    if (this.started) return;
    this.started = true;
    this.visible = document.visibilityState !== "hidden";
    document.addEventListener("visibilitychange", this.onVisibility);
    window.addEventListener("pagehide", this.onPageHide);
    this.scheduleWatch(0);
  }

  /** Safe to call and then `start()` again (React's development double-mount does exactly that). */
  stop(): void {
    if (!this.started) return;
    this.started = false;
    document.removeEventListener("visibilitychange", this.onVisibility);
    window.removeEventListener("pagehide", this.onPageHide);
    this.clearWatch();
    this.clearCallPoll();
    this.clearClock();
    this.clearSummary();
    this.stopRinging();
    if (this.snap.mode === "active" && this.snap.call) endOnUnload(this.snap.call.id);
    this.closeEngine();
    this.set(IDLE_SNAPSHOT);
  }

  /** Checkout, search, discover and the live room: no watcher, no banner. A live call stays. */
  setSuppressed(suppressed: boolean): void {
    if (this.suppressed === suppressed) return;
    this.suppressed = suppressed;
    if (suppressed) {
      this.clearWatch();
      if (this.snap.mode === "incoming") {
        // Not declined: it keeps ringing, and coming back in time still shows it.
        this.stopRinging();
        this.clearCallPoll();
        this.set({ mode: "idle", call: null });
      }
    } else {
      this.scheduleWatch(0);
    }
  }

  private onVisibility = (): void => {
    this.visible = document.visibilityState !== "hidden";
    if (this.visible) this.scheduleWatch(0);
  };

  private onPageHide = (): void => {
    if (this.snap.mode === "active" && this.snap.call) endOnUnload(this.snap.call.id);
  };

  /* ── the watcher ────────────────────────────────────────────────────── */

  private clearWatch(): void {
    if (this.watchTimer) clearTimeout(this.watchTimer);
    this.watchTimer = null;
  }

  private watchingAllowed(): boolean {
    return this.started && !this.disabled && !this.suppressed
      && this.snap.mode !== "incoming" && this.snap.mode !== "active";
  }

  private scheduleWatch(delay: number): void {
    this.clearWatch();
    if (!this.watchingAllowed()) return;
    this.watchTimer = setTimeout(() => void this.watchTick(), delay);
  }

  private async watchTick(): Promise<void> {
    this.watchTimer = null;
    if (!this.watchingAllowed()) return;
    const res = await this.api.incoming();
    if (!this.watchingAllowed()) return;

    if (!res.ok) {
      // Calls switched off, or signed out: stop for the rest of this page's life.
      if (res.code === "FEATURE_DISABLED" || res.status === 401 || res.status === 403) {
        this.disabled = true;
        return;
      }
      this.scheduleWatch(WATCH_RETRY_MS);
      return;
    }

    const call = res.data.call;
    if (call && !this.dismissed.has(call.id)) {
      this.iceServers = res.data.iceServers ?? this.iceServers;
      this.enterIncoming(call);
      return;
    }
    this.scheduleWatch(this.visible ? WATCH_VISIBLE_MS : WATCH_HIDDEN_MS);
  }

  /* ── incoming ───────────────────────────────────────────────────────── */

  private enterIncoming(call: CallView): void {
    this.clearSummary();
    this.clearWatch();
    this.set({ mode: "incoming", call, notice: null, overNote: null, busy: false, engine: "idle" });
    this.startRinging(call);
    this.scheduleCallPoll(RING_POLL_MS);
  }

  async accept(): Promise<void> {
    const call = this.snap.call;
    if (this.snap.mode !== "incoming" || !call || this.snap.busy) return;
    this.stopRinging();
    // Stop watching the ring first: a poll landing mid-accept would see our
    // own `accepted` and read it as "answered elsewhere".
    this.clearCallPoll();
    this.set({ busy: true });
    const res = await this.api.respond(call.id, "accept", this.deps.tabId);
    if (this.snap.call?.id !== call.id) return;

    if (!res.ok) {
      this.clearCallPoll();
      this.set({ mode: "idle", call: null, busy: false, notice: res.message });
      this.scheduleWatch(WATCH_VISIBLE_MS);
      return;
    }
    this.iceServers = res.data.iceServers ?? this.iceServers;
    if (!res.data.claimed) {
      const fresh = res.data.call;
      if (fresh.status === "accepted" || fresh.status === "connected") {
        this.dismissed.add(call.id);
        this.clearCallPoll();
        this.set({ mode: "idle", call: null, busy: false, notice: ANSWERED_ELSEWHERE });
        this.scheduleWatch(WATCH_VISIBLE_MS);
      } else {
        this.showOver(fresh, null);
      }
      return;
    }
    claimCallOwnership(call.id, this.deps.tabId);
    this.beginActive(res.data.call, "callee");
  }

  decline(): void {
    const call = this.snap.call;
    if (this.snap.mode !== "incoming" || !call) return;
    this.stopRinging();
    this.clearCallPoll();
    this.dismissed.add(call.id);
    this.set({ mode: "idle", call: null, busy: false });
    void this.api.respond(call.id, "decline", this.deps.tabId);
    this.scheduleWatch(WATCH_VISIBLE_MS);
  }

  /* ── outgoing, and the button's hand-off ────────────────────────────── */

  attach(detail: CallAttachDetail): void {
    const call = detail.call;
    const mode = this.snap.mode;
    if ((mode === "active" || mode === "incoming") && this.snap.call?.id === call.id) return;
    if (mode === "active") {
      this.set({ notice: "Finish your current call first." });
      return;
    }
    this.iceServers = detail.iceServers;
    if (isTerminal(call.status)) {
      this.showOver(call, null);
      return;
    }
    if (call.myRole === "callee") {
      // They rang first: answer their call rather than start a second one.
      this.dismissed.delete(call.id);
      this.enterIncoming(call);
      return;
    }
    if (detail.existing && (call.status === "accepted" || call.status === "connected")) {
      this.set({ notice: "You're already on this call in another tab." });
      return;
    }
    if (!claimCallOwnership(call.id, this.deps.tabId)) {
      this.set({ notice: "You're already calling them in another tab." });
      return;
    }
    this.beginActive(call, "caller");
  }

  /* ── an active call ─────────────────────────────────────────────────── */

  private beginActive(call: CallView, role: "caller" | "callee"): void {
    this.clearWatch();
    this.clearSummary();
    this.stopRinging();
    this.closeEngine();
    this.since = 0;
    this.connectedReported = false;
    this.warned = false;
    this.skewMs = Date.parse(call.serverNow) - Date.now() || 0;
    this.set({
      mode: "active", call, engine: "idle", muted: false, notice: null, overNote: null,
      busy: false, serverNowMs: Date.now() + this.skewMs,
    });

    const options: EngineOptions = {
      role,
      iceServers: this.iceServers,
      send: async (kind, payload) => (await this.api.signal(call.id, kind, payload)).ok,
      onState: (state) => this.onEngineState(call.id, state),
      onRemoteStream: (stream) => this.deps.onRemoteStream(stream),
      onMicError: () => void this.finish(call.id, role === "caller" ? "hangup" : "connect_failed", MIC_BLOCKED),
    };
    this.engine = this.deps.createEngine ? this.deps.createEngine(options) : new CallEngine(options);
    this.scheduleCallPoll(0);
    void this.engine.start();
  }

  private onEngineState(callId: string, state: EngineState): void {
    if (this.snap.call?.id !== callId || this.snap.mode !== "active") return;
    if (state === "closed") return;
    this.set({ engine: state });
    if (state === "connected" && !this.connectedReported) {
      this.connectedReported = true;
      void this.api.connected(callId).then((res) => {
        if (res.ok) this.updateCall(res.data.call);
      });
    }
    if (state === "failed") void this.finish(callId, "connect_failed", null);
  }

  toggleMute(): void {
    if (this.snap.mode !== "active") return;
    const muted = !this.snap.muted;
    this.engine?.setMuted(muted);
    this.set({ muted });
  }

  async hangUp(reason: ClientEndReason = "hangup"): Promise<void> {
    const call = this.snap.call;
    if (this.snap.mode !== "active" || !call) return;
    await this.finish(call.id, reason, null);
  }

  private async finish(callId: string, reason: ClientEndReason, note: string | null): Promise<void> {
    if (this.finishing === callId) return;
    this.finishing = callId;
    this.clearCallPoll();
    this.clearClock();
    this.closeEngine();
    releaseCallOwnership(callId, this.deps.tabId);
    this.set({ busy: true });
    const res: ApiResult<{ call: CallView; alreadyEnded: boolean }> = await this.api.end(callId, reason);
    this.finishing = null;
    const fallback = this.snap.call && this.snap.call.id === callId
      ? { ...this.snap.call, status: "ended" as const, endReason: "hangup" as const }
      : null;
    const call = res.ok ? res.data.call : fallback;
    if (call) this.showOver(call, note);
    else this.set({ mode: "idle", call: null, busy: false });
  }

  dismiss(): void {
    this.clearSummary();
    if (this.snap.mode === "over") this.set({ mode: "idle", call: null, overNote: null, notice: null, busy: false });
    else this.set({ notice: null });
    this.scheduleWatch(this.visible ? WATCH_VISIBLE_MS : WATCH_HIDDEN_MS);
  }

  private showOver(call: CallView, note: string | null): void {
    this.stopRinging();
    this.clearCallPoll();
    this.clearClock();
    this.closeEngine();
    releaseCallOwnership(call.id, this.deps.tabId);
    this.dismissed.add(call.id);
    this.set({ mode: "over", call, overNote: note, engine: "closed", busy: false });
    this.clearSummary();
    this.summaryTimer = setTimeout(() => this.dismiss(), SUMMARY_MS);
    // A finished call should not stop the next one from reaching us.
    this.scheduleWatch(WATCH_VISIBLE_MS);
  }

  private updateCall(call: CallView): void {
    if (this.snap.call?.id !== call.id) return;
    this.skewMs = Date.parse(call.serverNow) - Date.now() || this.skewMs;
    this.set({ call, serverNowMs: Date.now() + this.skewMs });
    if (call.status === "connected") this.ensureClock();
  }

  /* ── the call loop ──────────────────────────────────────────────────── */

  private clearCallPoll(): void {
    if (this.callTimer) clearTimeout(this.callTimer);
    this.callTimer = null;
  }

  private scheduleCallPoll(delay: number): void {
    this.clearCallPoll();
    this.callTimer = setTimeout(() => void this.callTick(), delay);
  }

  private async callTick(): Promise<void> {
    this.callTimer = null;
    const call = this.snap.call;
    const mode = this.snap.mode;
    if (!this.started || !call || (mode !== "incoming" && mode !== "active")) return;

    const res = await this.api.poll(call.id, this.since);
    // The state may have moved on while the request was out — including an
    // accept now in flight, which owns what happens next.
    if (this.snap.call?.id !== call.id || this.snap.mode !== mode) return;
    if (mode === "incoming" && this.snap.busy) return;

    if (res.ok) {
      const fresh = res.data.call;
      const last = res.data.signals[res.data.signals.length - 1];
      if (last) this.since = Math.max(this.since, last.id);

      if (mode === "incoming") {
        if (isTerminal(fresh.status)) {
          this.showOver(fresh, null);
          return;
        }
        if (fresh.status === "accepted" || fresh.status === "connected") {
          this.dismissed.add(fresh.id);
          this.stopRinging();
          this.set({ mode: "idle", call: null, notice: ANSWERED_ELSEWHERE });
          this.scheduleWatch(WATCH_VISIBLE_MS);
          return;
        }
        this.updateCall(fresh);
      } else {
        if (res.data.signals.length > 0) void this.engine?.handleSignals(res.data.signals);
        if (isTerminal(fresh.status)) {
          this.showOver(fresh, null);
          return;
        }
        if (!res.data.featureOn) {
          void this.finish(fresh.id, "switched_off", null);
          return;
        }
        this.updateCall(fresh);
      }
    } else if (res.status === 404 || res.status === 401) {
      this.closeEngine();
      this.set({ mode: "idle", call: null, busy: false });
      this.scheduleWatch(WATCH_VISIBLE_MS);
      return;
    }

    const connected = this.snap.mode === "active" && this.snap.call?.status === "connected";
    this.scheduleCallPoll(this.snap.mode === "incoming" ? RING_POLL_MS : connected ? LIVE_POLL_MS : SETUP_POLL_MS);
  }

  /* ── the clock: timer display and the 15-minute cap ─────────────────── */

  private clearClock(): void {
    if (this.clockTimer) clearInterval(this.clockTimer);
    this.clockTimer = null;
  }

  private ensureClock(): void {
    if (this.clockTimer) return;
    this.clockTimer = setInterval(() => this.clockTick(), 1_000);
  }

  private clockTick(): void {
    const call = this.snap.call;
    if (this.snap.mode !== "active" || !call || call.status !== "connected" || !call.connectedAt) {
      this.clearClock();
      return;
    }
    const nowMs = Date.now() + this.skewMs;
    const elapsed = (nowMs - Date.parse(call.connectedAt)) / 1000;
    if (elapsed >= call.maxCallSeconds) {
      void this.hangUp("max_duration");
      return;
    }
    if (!this.warned && elapsed >= call.maxCallSeconds - WARN_BEFORE_END_SECONDS) {
      this.warned = true;
      this.set({ serverNowMs: nowMs, notice: "One minute left on this call." });
      return;
    }
    this.set({ serverNowMs: nowMs });
  }

  /* ── ringing ────────────────────────────────────────────────────────── */

  private startRinging(call: CallView): void {
    if (!this.stopRing) this.stopRing = startRingtone();
    if (this.ringTitle === null) {
      this.originalTitle = document.title;
      this.ringTitle = `Incoming call — ${call.otherName ?? "someone"}`;
      document.title = this.ringTitle;
    }
  }

  private stopRinging(): void {
    this.stopRing?.();
    this.stopRing = null;
    // Put the title back only if nothing else (a navigation) has changed it since.
    if (this.ringTitle !== null && document.title === this.ringTitle && this.originalTitle !== null) {
      document.title = this.originalTitle;
    }
    this.ringTitle = null;
    this.originalTitle = null;
  }

  private closeEngine(): void {
    const engine = this.engine;
    this.engine = null;
    engine?.close();
    this.deps.onRemoteStream(null);
  }

  private clearSummary(): void {
    if (this.summaryTimer) clearTimeout(this.summaryTimer);
    this.summaryTimer = null;
  }
}
