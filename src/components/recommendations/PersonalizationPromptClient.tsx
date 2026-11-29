"use client";
/**
 * The one-time "Get better matches" prompt on Discover and Search (227).
 *
 * Both answers are recorded, which is what makes it one-time: "Not now"
 * stores `false`, and the server half only renders while the stored choice
 * is null. Either answer refreshes the server render, so the results on the
 * page re-rank in place — no sign-out, no reload.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { PERSONALIZATION_ENDPOINT } from "./PersonalizationSwitch";

export default function PersonalizationPromptClient({ className = "" }: { className?: string }) {
  const router = useRouter();
  const [answered, setAnswered] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function choose(personalized: boolean) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(PERSONALIZATION_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ personalized }),
      });
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: { message?: string } } | null;
      if (!res.ok || json?.ok !== true) {
        setError(json?.error?.message ?? "Could not save. Try again.");
        return;
      }
      setAnswered(true);
      router.refresh();
    } catch {
      setError("Could not save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (answered) return null;

  return (
    <aside
      aria-label="Better matches"
      aria-busy={busy}
      data-testid="personalization-prompt"
      className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/25 bg-accent/60 px-4 py-2 text-sm ${className}`}
    >
      <p className="min-w-0">
        <strong>Get better matches.</strong>
        <span className="text-muted-foreground"> Rank classes by your learning focus and interests.</span>
      </p>
      <div className="flex gap-2">
        <button type="button" className="btn-primary" onClick={() => choose(true)}>Turn on</button>
        <button type="button" className="btn-ghost" onClick={() => choose(false)}>Not now</button>
      </div>
      {error && <p role="alert" className="w-full text-xs text-destructive">{error}</p>}
    </aside>
  );
}
