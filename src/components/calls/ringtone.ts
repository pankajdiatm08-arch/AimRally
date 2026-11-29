/**
 * A quiet two-tone ring, synthesised with Web Audio — no audio file to ship
 * or cache, and nothing fetched from anywhere.
 *
 * Browsers only let a page make sound after the person has interacted with
 * it. If they have not, the AudioContext stays suspended and this is simply
 * silent: the banner and the tab title still say a call is coming in.
 */
type AudioContextCtor = typeof AudioContext;

export function startRingtone(): () => void {
  if (typeof window === "undefined") return () => undefined;
  const Ctor: AudioContextCtor | undefined =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;
  if (!Ctor) return () => undefined;

  let ctx: AudioContext;
  try {
    ctx = new Ctor();
  } catch {
    return () => undefined;
  }
  let stopped = false;

  const ring = () => {
    if (stopped || ctx.state === "closed") return;
    const t = ctx.currentTime;
    for (const [offset, freq] of [[0, 440], [0.28, 480]] as const) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t + offset);
      gain.gain.exponentialRampToValueAtTime(0.05, t + offset + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + offset + 0.22);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t + offset);
      osc.stop(t + offset + 0.25);
    }
  };

  void ctx.resume().catch(() => undefined);
  ring();
  const timer = setInterval(ring, 2000);

  return () => {
    stopped = true;
    clearInterval(timer);
    void ctx.close().catch(() => undefined);
  };
}
