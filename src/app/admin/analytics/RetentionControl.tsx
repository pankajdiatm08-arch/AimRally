"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export default function RetentionControl({ initialDays }: { initialDays: number }) {
  const router = useRouter();
  const [days, setDays] = useState(initialDays);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch("/api/admin/analytics/retention", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ retentionDays: days, reason }),
      });
      const body = await response.json() as {
        ok: boolean;
        data?: { retentionDays: number };
        error?: { message?: string };
      };
      if (!response.ok || !body.ok) throw new Error(body.error?.message || "Unable to update retention.");
      setReason("");
      setMessage(`Retention updated to ${body.data?.retentionDays ?? days} days.`);
      router.refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to update retention.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card mt-7 p-5" aria-labelledby="analytics-retention-heading">
      <h2 id="analytics-retention-heading" className="font-bold">Data retention</h2>
      <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
        Product-event payloads are privacy bounded and automatically removed after this period. Changes are audited.
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-[10rem_1fr_auto] sm:items-end">
        <label className="text-sm font-semibold" htmlFor="analytics-retention-days">
          Retention days
          <input id="analytics-retention-days"
            className="input mt-1 w-full"
            type="number"
            min={30}
            max={730}
            value={days}
            onChange={(event) => setDays(Number(event.target.value))}
          />
        </label>
        <label className="text-sm font-semibold" htmlFor="analytics-retention-reason">
          Change reason
          <input id="analytics-retention-reason"
            className="input mt-1 w-full"
            value={reason}
            maxLength={500}
            onChange={(event) => setReason(event.target.value)}
            placeholder="Required for the audit log"
          />
        </label>
        <button className="btn-secondary" type="button" disabled={busy || reason.trim().length < 3} onClick={save}>
          {busy ? "Saving…" : "Save retention"}
        </button>
      </div>
      {message && <p className="mt-3 text-sm" role="status">{message}</p>}
    </section>
  );
}
