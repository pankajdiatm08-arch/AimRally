"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
export default function AssessmentStartButton({ runId, existingAttemptId }: { runId: string; existingAttemptId: string | null }) {
  const router = useRouter(); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  async function start() { if (existingAttemptId) { router.push(`/assessments/attempts/${existingAttemptId}`); return; } setBusy(true); setError(""); try { const response = await fetch(`/api/assessments/runs/${runId}/start`, { method: "POST" }); const json = await response.json(); if (!json.ok) throw new Error(json.error?.message ?? "Could not start the test."); router.push(`/assessments/attempts/${json.data.attemptId}`); } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not reach the server."); } finally { setBusy(false); } }
  return <div><button type="button" className="btn-primary" onClick={() => void start()} disabled={busy}>{busy ? "Starting…" : existingAttemptId ? "Continue / review" : "Start assessment"}</button>{error && <p role="alert" className="mt-2 text-xs font-medium text-destructive">{error}</p>}</div>;
}
