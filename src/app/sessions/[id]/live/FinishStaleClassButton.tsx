"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export default function FinishStaleClassButton({ sessionId }: { sessionId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function finish() {
    setBusy(true);
    setError("");
    try {
      const closed = await fetch(`/api/sessions/${sessionId}/live`, { method: "DELETE" }).then((r) => r.json());
      if (!closed.ok) throw new Error(closed.error?.message ?? "Could not reconcile the closed room.");
      if (closed.data?.requiresManualAttendanceReview === true) {
        router.push(`/sessions/${sessionId}#attendance`);
        return;
      }
      const completed = await fetch(`/api/sessions/${sessionId}/complete`, { method: "POST" }).then((r) => r.json());
      if (!completed.ok) throw new Error(completed.error?.message ?? "The room was closed, but the class could not be completed.");
      router.push(`/sessions/${sessionId}`);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not finish the class.");
      setBusy(false);
    }
  }

  return (
    <div className="mt-4">
      <button type="button" className="btn-primary" onClick={() => void finish()} disabled={busy}>
        {busy ? "Finishing…" : "Finish class"}
      </button>
      {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
    </div>
  );
}
