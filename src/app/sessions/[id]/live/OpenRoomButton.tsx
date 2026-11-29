"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

/**
 * Opening the room used to be a plain HTML form posting straight to the
 * API — which returns JSON, so a mentor clicking it was navigated off the
 * class entirely to a raw `{"ok":true,...}` response instead of into the
 * room. This calls the same route through `fetch` and refreshes the
 * server component in place, the same pattern `LiveRoom`'s `endSession`
 * already uses.
 */
export default function OpenRoomButton({ sessionId }: { sessionId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function open() {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch(`/api/sessions/${sessionId}/live`, { method: "POST" });
      const json = await res.json();
      if (json.ok) {
        if (json.data?.opening) {
          // Another request owns the cross-process provider lease. Poll the
          // read endpoint until it finalises instead of creating a second
          // Daily/100ms room.
          const deadline = Date.now() + 30_000;
          while (Date.now() < deadline) {
            await new Promise((resolve) => setTimeout(resolve, 1_000));
            const state = await fetch(`/api/sessions/${sessionId}/live`, {
              cache: "no-store",
            }).then((r) => r.json()).catch(() => null);
            if (state?.ok && state.data?.open) {
              router.refresh();
              return;
            }
          }
          setErr("The provider is taking longer than expected. Try again in a moment.");
          setBusy(false);
          return;
        }
        router.refresh();
      } else {
        setErr(json.error?.message ?? "Could not open the room.");
        setBusy(false);
      }
    } catch {
      setErr("Could not reach the server.");
      setBusy(false);
    }
  }

  return (
    <div className="mt-4">
      <button type="button" className="btn-primary" onClick={() => void open()} disabled={busy}>
        {busy ? "Opening…" : "Open the room"}
      </button>
      {err && <p role="alert" className="mt-2 text-xs text-destructive">{err}</p>}
    </div>
  );
}
