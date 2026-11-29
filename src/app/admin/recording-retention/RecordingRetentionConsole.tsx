"use client";

import { useState } from "react";
import { requestApi } from "@/lib/api/client";
import type { RecordingRetentionSettings } from "@/lib/db";

const PRESETS = [1, 7, 30, 90, 180, 365] as const;

export default function RecordingRetentionConsole({ initialSettings }: { initialSettings: RecordingRetentionSettings }) {
  const [settings, setSettings] = useState(initialSettings);
  const [days, setDays] = useState(String(initialSettings.retentionDays));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const requestedDays = Number(days);
  const validDays = Number.isInteger(requestedDays) && requestedDays >= 1 && requestedDays <= 365;

  async function save() {
    if (!validDays || reason.trim().length < 3) return;
    setBusy(true);
    setMessage(null);
    setError(null);
    const result = await requestApi<RecordingRetentionSettings>("/api/admin/recording-retention", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ retentionDays: requestedDays, reason: reason.trim() }),
    });
    if (!result.ok) {
      setError(result.message);
      setBusy(false);
      return;
    }
    setSettings(result.data);
    setDays(String(result.data.retentionDays));
    setReason("");
    setMessage(`New recordings will be available for ${result.data.retentionDays} day${result.data.retentionDays === 1 ? "" : "s"}. Existing recording expiry dates are unchanged.`);
    setBusy(false);
  }

  return (
    <div className="mx-auto max-w-3xl py-6">
      <header>
        <p className="eyebrow">Hosted class recordings</p>
        <h1 className="mt-2 text-3xl font-bold leading-tight">Recording retention</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          Set how long a newly published or replacement class recording remains available to people marked present.
          This does not alter an existing recording&apos;s expiry, class payment, or stored personal download grant. A grant never extends access beyond that recording&apos;s expiry.
        </p>
      </header>

      {message && <p role="status" className="notice-success mt-6 text-sm">{message}</p>}
      {error && <p role="alert" className="notice-error mt-6 text-sm">{error}</p>}

      <section className="card mt-6 p-5" aria-labelledby="recording-retention-policy">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <div>
            <h2 id="recording-retention-policy" className="font-bold">Publication policy</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Current policy: <strong>{settings.retentionDays} day{settings.retentionDays === 1 ? "" : "s"}</strong> for the next publication.
            </p>
          </div>
          <span className="chip">platform controlled</span>
        </div>

        <div className="mt-5 flex flex-wrap gap-2" aria-label="Common retention periods">
          {PRESETS.map((preset) => (
            <button
              key={preset}
              className={requestedDays === preset ? "btn-primary text-sm" : "btn-ghost text-sm"}
              type="button"
              disabled={busy}
              onClick={() => setDays(String(preset))}
            >
              {preset} day{preset === 1 ? "" : "s"}
            </button>
          ))}
        </div>

        <div className="mt-5 grid gap-4 sm:grid-cols-[11rem_1fr]">
          <label className="text-sm font-semibold" htmlFor="recording-retention-days">
            Retention days
            <input id="recording-retention-days" className="input mt-1 w-full" type="number" min={1} max={365}
              value={days} disabled={busy} onChange={(event) => setDays(event.target.value)} />
          </label>
          <label className="text-sm font-semibold" htmlFor="recording-retention-reason">
            Audit reason
            <input id="recording-retention-reason" className="input mt-1 w-full" maxLength={500}
              value={reason} disabled={busy} onChange={(event) => setReason(event.target.value)}
              placeholder="Why this future-publication policy is changing" />
          </label>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button className="btn-primary" type="button" disabled={busy || !validDays || reason.trim().length < 3} onClick={() => void save()}>
            {busy ? "Saving…" : "Save retention policy"}
          </button>
          <p className="text-xs text-muted-foreground">Allowed range: 1 to 365 days. Every change records who changed it and why.</p>
        </div>
      </section>

      <section className="notice-info mt-6 text-sm" aria-labelledby="recording-retention-expiry">
        <h2 id="recording-retention-expiry" className="font-semibold">What happens at expiry</h2>
        <p className="mt-1">
          New playback and offline-download links stop at the recorded expiry. The scheduled maintenance sweep then queues and removes the private video and caption files; it never deletes them from a mentor or learner request. An already-issued short-lived link can last only until its existing expiry.
        </p>
      </section>
    </div>
  );
}
