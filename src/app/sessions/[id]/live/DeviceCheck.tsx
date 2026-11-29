"use client";
import { useEffect, useRef, useState } from "react";
import { Camera, Mic, MicOff, VideoOff } from "lucide-react";

/**
 * A camera/mic self-test, available before the room itself is reachable.
 *
 * ⚠️  DELIBERATELY NOT A GATE. This never blocks entry to the room — it is
 *     an optional, collapsible check. Two reasons: some learners join by
 *     audio only on purpose (low bandwidth, a shared room), and RealtimeKit
 *     rooms already run their OWN device-setup screen
 *     (`show-setup-screen="true"` in `RealtimeKitEmbed.tsx`) right before
 *     the call starts — this exists for the wait beforehand, and for
 *     external (non-in-product) links where nothing else offers it.
 *
 * ⚠️  TRACKS ARE STOPPED ON UNMOUNT AND ON "TURN OFF", EXPLICITLY.
 *     A camera/mic left "in use" after a learner navigates away is exactly
 *     the kind of thing that reads as a privacy bug, not a polish miss.
 *
 * `prominent` is for the learner's waiting panel, where this is the one
 * useful thing a person can actually do with the wait. The mentor's copy
 * beside "open the room" stays quiet: they have a button to press, and a
 * device check competing with it would be the wrong loudest thing.
 */
export default function DeviceCheck({ prominent = false }: { prominent?: boolean }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<"idle" | "requesting" | "ready" | "denied" | "unsupported">("idle");
  const [level, setLevel] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const frameRef = useRef<number | null>(null);

  function stopAll() {
    frameRef.current != null && cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    void audioCtxRef.current?.close();
    audioCtxRef.current = null;
    setLevel(0);
  }

  async function start() {
    setStatus("requesting");
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus("unsupported");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }

      const AudioCtx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        const tick = () => {
          analyser.getByteFrequencyData(data);
          const avg = data.reduce((sum, v) => sum + v, 0) / data.length;
          setLevel(Math.min(100, Math.round((avg / 255) * 100 * 2.2)));
          frameRef.current = requestAnimationFrame(tick);
        };
        tick();
      }

      setStatus("ready");
    } catch {
      setStatus("denied");
    }
  }

  useEffect(() => stopAll, []);

  function toggle() {
    if (open) {
      stopAll();
      setStatus("idle");
      setOpen(false);
    } else {
      setOpen(true);
      void start();
    }
  }

  return (
    <div
      className={`mt-4 rounded-xl border bg-card ${
        prominent ? "border-primary/30 shadow-[var(--shadow-1)]" : "border-border"
      }`}
    >
      {/* min-h-[2.75rem] is the repo's 44px floor, stated rather than
          inferred from padding — py-3 landed on exactly 44px and any later
          type change would have quietly dropped it below. */}
      <button
        type="button"
        onClick={toggle}
        className="flex min-h-[2.75rem] w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm font-bold text-foreground"
        aria-expanded={open}
      >
        <span className="inline-flex items-center gap-2">
          {prominent ? (
            <span
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10"
              aria-hidden
            >
              <Camera className="h-4 w-4 text-primary" />
            </span>
          ) : (
            <Camera className="h-4 w-4 shrink-0 text-primary" aria-hidden />
          )}
          <span>
            Test your camera &amp; microphone
            {prominent && (
              <span className="mt-0.5 block text-xs font-medium text-muted-foreground">
                Find a blocked mic now, not when everyone is already there.
              </span>
            )}
          </span>
        </span>
        <span
          className={
            prominent
              ? "shrink-0 rounded-lg border border-primary/40 px-3 py-1.5 text-xs font-bold text-primary"
              : "shrink-0 text-xs font-medium text-muted-foreground"
          }
        >
          {open ? "Hide" : "Test now"}
        </span>
      </button>

      {open && (
        <div className="border-t border-border p-4">
          {status === "requesting" && (
            <p className="text-sm text-muted-foreground">Asking your browser for camera and microphone access…</p>
          )}

          {status === "unsupported" && (
            <p className="text-sm text-destructive">
              This browser cannot preview a camera or microphone. You can still join — the room itself may support more.
            </p>
          )}

          {status === "denied" && (
            <div className="flex items-start gap-2 text-sm text-destructive">
              <VideoOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <p>
                Camera or microphone access was blocked. Check your browser&apos;s site
                settings and allow both, then try again — this does not stop you from
                joining with audio only.
              </p>
            </div>
          )}

          {status === "ready" && (
            <div className="grid gap-3 sm:grid-cols-[minmax(0,220px)_1fr]">
              <video
                ref={videoRef}
                muted
                playsInline
                // bg-muted, not a slate literal: this is only the backdrop
                // behind an opaque video frame, and a hardcoded palette
                // class cannot follow a runtime rebrand.
                className="aspect-video w-full rounded-lg bg-muted object-cover"
              />
              <div className="flex flex-col justify-center gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-success">
                  <Mic className="h-4 w-4" aria-hidden /> Microphone level
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={level} aria-valuemin={0} aria-valuemax={100} aria-label="Microphone level">
                  <div
                    className="h-full rounded-full bg-success/100 transition-[width] duration-100"
                    style={{ width: `${level}%` }}
                  />
                </div>
                <p className="text-xs text-muted-foreground">Speak normally — the bar above should move.</p>
                <button
                  type="button"
                  onClick={toggle}
                  className="btn-ghost mt-1 w-fit gap-1.5 text-xs"
                >
                  <MicOff className="h-3.5 w-3.5" aria-hidden /> Turn off camera &amp; mic
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
