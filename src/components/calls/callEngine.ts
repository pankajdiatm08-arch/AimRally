/**
 * The WebRTC side of an in-app call: one microphone track each way, peer to
 * peer, negotiated over the HTTP-polled signalling in migration 229.
 *
 * ⚠️  AUDIO ONLY, AND NOTHING IS RECORDED. `getUserMedia({ audio: true })`,
 *     no video, no MediaRecorder anywhere in this feature. The audio never
 *     touches the platform's servers.
 *
 * ⚠️  ICE: SEND THE DESCRIPTION WITH WHAT IS ALREADY GATHERED, THEN TRICKLE.
 *     Polling makes every signalling hop cost about a second, so a pure
 *     trickle exchange would be slow. The offer/answer waits (briefly) for
 *     gathering to finish and carries its candidates inside the SDP; anything
 *     found later is trickled. Candidates that surface while the description
 *     is being sent are buffered and sent after it, unless the SDP already
 *     carried them — none is lost in the gap between the two.
 *
 * Framework-free on purpose, so the React host only orchestrates.
 */
import type { CallSignal, IceServer } from "@/lib/calls/types";

export type EngineState = "idle" | "media" | "negotiating" | "connected" | "failed" | "closed";

export type EngineOptions = {
  role: "caller" | "callee";
  iceServers: IceServer[];
  /** Post one signal. Resolves false if the server refused it. */
  send: (kind: "offer" | "answer" | "ice", payload: Record<string, unknown>) => Promise<boolean>;
  onState: (state: EngineState) => void;
  onRemoteStream: (stream: MediaStream) => void;
  onMicError: (error: unknown) => void;
};

/** Long enough for STUN on a normal network; short enough that a blocked STUN server costs little. */
const GATHER_WAIT_MS = 2_500;
/** A `disconnected` blip often recovers by itself; only give up if it does not. */
const DISCONNECT_GRACE_MS = 8_000;

export class CallEngine {
  private pc: RTCPeerConnection | null = null;
  private local: MediaStream | null = null;
  private closed = false;
  private state: EngineState = "idle";
  private descriptionSent = false;
  private remoteSet = false;
  private answered = false;
  private sentSdp = "";
  private bufferedLocalIce: RTCIceCandidateInit[] = [];
  private pendingRemoteIce: RTCIceCandidateInit[] = [];
  private queuedSignals: CallSignal[] = [];
  private seen = new Set<number>();
  private disconnectTimer: ReturnType<typeof setTimeout> | null = null;
  /** Ends a gather wait early; set only while one is pending. */
  private stopGathering: (() => void) | null = null;
  private processing: Promise<void> = Promise.resolve();

  constructor(private readonly opts: EngineOptions) {}

  get current(): EngineState {
    return this.state;
  }

  /** The peer connection, for diagnostics only (the probe reads `connectionState`). */
  get connection(): RTCPeerConnection | null {
    return this.pc;
  }

  private setState(next: EngineState): void {
    if (this.state === next || this.state === "closed") return;
    this.state = next;
    this.opts.onState(next);
  }

  /**
   * Microphone first — without it there is no call — then the connection.
   * The caller makes the offer straight away so the callee can answer the
   * moment they press Accept.
   */
  async start(): Promise<boolean> {
    try {
      this.local = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    } catch (error) {
      this.opts.onMicError(error);
      return false;
    }
    if (this.closed) {
      this.stopLocal();
      return false;
    }
    this.setState("media");

    const pc = new RTCPeerConnection({
      iceServers: this.opts.iceServers.map((s) => ({
        urls: s.urls,
        ...(s.username ? { username: s.username } : {}),
        ...(s.credential ? { credential: s.credential } : {}),
      })),
    });
    this.pc = pc;
    for (const track of this.local.getAudioTracks()) pc.addTrack(track, this.local);

    pc.ontrack = (event) => {
      const [stream] = event.streams;
      this.opts.onRemoteStream(stream ?? new MediaStream([event.track]));
    };
    pc.onicecandidate = (event) => {
      if (!event.candidate) return;
      const init = event.candidate.toJSON();
      if (!this.descriptionSent) {
        this.bufferedLocalIce.push(init);
        return;
      }
      void this.opts.send("ice", { ...init });
    };
    pc.onconnectionstatechange = () => this.onConnectionChange();
    pc.oniceconnectionstatechange = () => this.onConnectionChange();

    if (this.opts.role === "caller") {
      this.setState("negotiating");
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await this.waitForGathering();
      if (this.closed) return false;
      const sdp = pc.localDescription?.sdp ?? offer.sdp ?? "";
      await this.sendDescription("offer", sdp);
    }

    // Anything the host fed in before the connection existed.
    const queued = this.queuedSignals;
    this.queuedSignals = [];
    await this.handleSignals(queued);
    return true;
  }

  /** Feed signals from a poll. Safe to call with repeats; each id is applied once. */
  handleSignals(signals: CallSignal[]): Promise<void> {
    this.processing = this.processing.then(async () => {
      for (const signal of signals) {
        if (this.closed) return;
        if (!this.pc) {
          this.queuedSignals.push(signal);
          continue;
        }
        if (this.seen.has(signal.id)) continue;
        this.seen.add(signal.id);
        try {
          if (signal.kind === "offer" && this.opts.role === "callee") await this.applyOffer(signal.payload);
          else if (signal.kind === "answer" && this.opts.role === "caller") await this.applyAnswer(signal.payload);
          else if (signal.kind === "ice") await this.addRemoteIce(signal.payload);
        } catch {
          // A malformed or out-of-order message is not fatal on its own; the
          // connection state decides whether the call lives.
        }
      }
    });
    return this.processing;
  }

  setMuted(muted: boolean): void {
    for (const track of this.local?.getAudioTracks() ?? []) track.enabled = !muted;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.disconnectTimer) clearTimeout(this.disconnectTimer);
    this.disconnectTimer = null;
    // A gather wait still pending holds the connection, and through its
    // handlers this engine and the controller, for up to GATHER_WAIT_MS after
    // the hang-up — a quick redial stacked several of them (S5-N10). End it
    // now; the code awaiting it sees `closed` and stops.
    this.stopGathering?.();
    const pc = this.pc;
    this.pc = null;
    if (pc) {
      // A closed connection that is still referenced somewhere keeps no
      // closure alive and fires nothing back into a finished call.
      pc.ontrack = null;
      pc.onicecandidate = null;
      pc.onconnectionstatechange = null;
      pc.oniceconnectionstatechange = null;
      try {
        pc.close();
      } catch {
        /* already closed */
      }
    }
    this.stopLocal();
    this.state = "closed";
    this.opts.onState("closed");
  }

  private stopLocal(): void {
    for (const track of this.local?.getTracks() ?? []) track.stop();
    this.local = null;
  }

  private async sendDescription(kind: "offer" | "answer", sdp: string): Promise<void> {
    this.sentSdp = sdp;
    this.descriptionSent = await this.opts.send(kind, { type: kind, sdp });
    if (!this.descriptionSent) return;
    const buffered = this.bufferedLocalIce;
    this.bufferedLocalIce = [];
    for (const candidate of buffered) {
      if (candidate.candidate && this.sentSdp.includes(candidate.candidate)) continue;
      void this.opts.send("ice", { ...candidate });
    }
  }

  private async applyOffer(payload: Record<string, unknown>): Promise<void> {
    const pc = this.pc;
    const sdp = typeof payload.sdp === "string" ? payload.sdp : null;
    // v1 negotiates once; a second offer is not a renegotiation we support.
    if (!pc || !sdp || this.answered) return;
    await pc.setRemoteDescription({ type: "offer", sdp });
    this.remoteSet = true;
    await this.flushRemoteIce();
    this.setState("negotiating");
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    this.answered = true;
    await this.waitForGathering();
    if (this.closed) return;
    await this.sendDescription("answer", pc.localDescription?.sdp ?? answer.sdp ?? "");
  }

  private async applyAnswer(payload: Record<string, unknown>): Promise<void> {
    const pc = this.pc;
    const sdp = typeof payload.sdp === "string" ? payload.sdp : null;
    if (!pc || !sdp || this.remoteSet || pc.signalingState !== "have-local-offer") return;
    await pc.setRemoteDescription({ type: "answer", sdp });
    this.remoteSet = true;
    await this.flushRemoteIce();
  }

  private async addRemoteIce(payload: Record<string, unknown>): Promise<void> {
    const init: RTCIceCandidateInit = {
      candidate: typeof payload.candidate === "string" ? payload.candidate : "",
      sdpMid: typeof payload.sdpMid === "string" ? payload.sdpMid : null,
      sdpMLineIndex: typeof payload.sdpMLineIndex === "number" ? payload.sdpMLineIndex : null,
      usernameFragment: typeof payload.usernameFragment === "string" ? payload.usernameFragment : null,
    };
    if (!this.remoteSet) {
      this.pendingRemoteIce.push(init);
      return;
    }
    await this.pc?.addIceCandidate(init).catch(() => undefined);
  }

  private async flushRemoteIce(): Promise<void> {
    const pending = this.pendingRemoteIce;
    this.pendingRemoteIce = [];
    for (const init of pending) await this.pc?.addIceCandidate(init).catch(() => undefined);
  }

  private waitForGathering(): Promise<void> {
    const pc = this.pc;
    if (!pc || pc.iceGatheringState === "complete") return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        pc.removeEventListener("icegatheringstatechange", check);
        if (this.stopGathering === done) this.stopGathering = null;
        resolve();
      };
      const check = () => {
        if (pc.iceGatheringState === "complete") done();
      };
      const timer = setTimeout(done, GATHER_WAIT_MS);
      pc.addEventListener("icegatheringstatechange", check);
      this.stopGathering = done;
    });
  }

  private onConnectionChange(): void {
    const pc = this.pc;
    if (!pc || this.closed) return;
    // `connectionState` where the browser has it; the ICE state otherwise.
    const ice = pc.iceConnectionState;
    const state = pc.connectionState ?? (ice === "completed" ? "connected" : ice);

    if (state === "connected" || ice === "connected" || ice === "completed") {
      if (this.disconnectTimer) clearTimeout(this.disconnectTimer);
      this.disconnectTimer = null;
      this.setState("connected");
      return;
    }
    if (state === "failed") {
      this.setState("failed");
      return;
    }
    if (state === "disconnected" && !this.disconnectTimer) {
      this.disconnectTimer = setTimeout(() => {
        this.disconnectTimer = null;
        const now = this.pc?.connectionState ?? this.pc?.iceConnectionState;
        if (!this.closed && now !== "connected" && now !== "completed") this.setState("failed");
      }, DISCONNECT_GRACE_MS);
    }
  }
}
