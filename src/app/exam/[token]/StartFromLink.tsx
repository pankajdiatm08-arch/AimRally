"use client";
/**
 * Redeem, then start. Two server calls behind one button, because a candidate
 * should not have to understand that "being allowed in" and "beginning" are
 * separate things.
 *
 * ⚠️  ONE EXPLICIT CONFIRMATION. The clock starts on this click and does not
 *     pause, so the button says what it is about to do rather than starting a
 *     timed exam as a side effect of arriving on a page.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";

export default function StartFromLink({
  token, durationMinutes,
}: { token: string; durationMinutes: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setBusy(true);
    setError(null);
    try {
      const redeemed = await fetch("/api/assessments/links/redeem", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const redeemedJson = await redeemed.json();
      if (!redeemedJson.ok) {
        setError(redeemedJson.error?.message ?? "This link cannot be used.");
        return;
      }

      const started = await fetch(`/api/assessments/runs/${redeemedJson.data.runId}/start`, {
        method: "POST",
      });
      const startedJson = await started.json();
      if (!startedJson.ok) {
        setError(startedJson.error?.message ?? "Could not start the test.");
        return;
      }
      router.push(`/assessments/attempts/${startedJson.data.attemptId}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-5">
      <button type="button" onClick={() => void start()} disabled={busy} className="btn-primary w-full">
        {busy ? "Starting…" : `Start now — ${durationMinutes} minutes`}
      </button>
      <p className="mt-2 text-xs text-muted-foreground">
        The clock starts when you press this.
      </p>
      {error && (
        <p role="alert" className="mt-3 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm font-semibold text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
