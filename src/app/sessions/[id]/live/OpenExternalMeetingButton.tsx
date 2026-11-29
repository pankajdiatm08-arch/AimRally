"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/** Opens the platform workspace; the provider URL remains private until a participant clicks Join. */
export default function OpenExternalMeetingButton({ sessionId }: { sessionId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function open() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/sessions/${sessionId}/external-meeting/open`, { method: "POST" });
      const json = await response.json();
      if (!json.ok) {
        setError(json.error?.message ?? "Could not open the class workspace.");
        return;
      }
      router.refresh();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4">
      <button type="button" className="btn-primary" onClick={() => void open()} disabled={busy}>
        {busy ? "Opening…" : "Open class and video"}
      </button>
      <p className="mt-2 text-xs text-muted-foreground">
        Learners get a checked Join button; your provider link stays private.
      </p>
      {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
    </div>
  );
}
