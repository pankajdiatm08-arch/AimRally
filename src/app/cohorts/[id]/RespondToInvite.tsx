"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

/** Accept or decline a cohort invitation. Declining is a plain choice, not a hidden one. */
export default function RespondToInvite({ cohortId }: { cohortId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function respond(accept: boolean) {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch(`/api/cohorts/${cohortId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accept }),
      });
      const json = await res.json();
      if (json.ok) router.refresh();
      else setErr(json.error?.message ?? "Could not record that.");
    } catch {
      setErr("Could not reach the server. Nothing changed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="mt-4 flex flex-wrap gap-2">
        <button className="btn-primary" onClick={() => void respond(true)} disabled={busy}>
          {busy ? "Saving…" : "Join the cohort"}
        </button>
        <button className="btn-ghost" onClick={() => void respond(false)} disabled={busy}>
          No thanks
        </button>
      </div>
      {err && <p role="alert" className="mt-3 text-sm text-destructive">{err}</p>}
    </>
  );
}
