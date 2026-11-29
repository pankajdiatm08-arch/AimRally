"use client";
/**
 * Replays what was typed before hydration (see lib/hydration/preHydrationInput.ts).
 * Polls every 100 ms because a form inside a Suspense boundary hydrates after
 * the root does; stops once nothing is waiting and 10 s have passed.
 */
import { useEffect } from "react";
import { replayPass, type PreInputApi } from "@/lib/hydration/preHydrationInput";

export default function PreHydrationInputReplay() {
  useEffect(() => {
    const api = (window as unknown as { __mpPreInput?: PreInputApi }).__mpPreInput;
    if (!api) return;
    const started = performance.now();
    let pending = new Map<HTMLInputElement | HTMLTextAreaElement, string>();
    let timer = 0;
    const tick = () => {
      pending = replayPass(api, pending, document);
      if (performance.now() - started > 10_000 && pending.size === 0) { api.stop(); return; }
      timer = window.setTimeout(tick, 100);
    };
    tick();
    return () => window.clearTimeout(timer);
  }, []);
  return null;
}
