"use client";

import { useEffect, useState } from "react";

type Settings = { max_mentor_slots: number; max_replacement_requests: number; max_extensions: number; extension_days: number };

export default function CampaignControlSettings() {
  const [settings, setSettings] = useState<Settings>({ max_mentor_slots: 3, max_replacement_requests: 3, max_extensions: 2, extension_days: 14 });
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function updateSetting(key: keyof Settings, value: string) {
    const parsed = Number(value);
    setSettings((current) => ({ ...current, [key]: Number.isFinite(parsed) ? parsed : current[key] }));
  }

  useEffect(() => { void fetch("/api/admin/campaign-control-settings").then((r) => r.json()).then((j) => { if (j.data) setSettings(j.data); }); }, []);

  async function save() {
    setBusy(true); setMessage(null);
    const res = await fetch("/api/admin/campaign-control-settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        maxMentorSlots: settings.max_mentor_slots,
        maxReplacementRequests: settings.max_replacement_requests,
        maxExtensions: settings.max_extensions,
        extensionDays: settings.extension_days,
        reason,
      }),
    });
    const json = await res.json();
    setBusy(false);
    if (!res.ok) { setMessage(json.error?.message ?? "Could not save settings."); return; }
    setReason(""); setMessage("Campaign controls saved.");
  }

  return <main className="mx-auto max-w-3xl py-8">
    <p className="eyebrow">Admin · learning pools</p>
    <h1 className="mt-2 text-3xl font-bold">Campaign controls</h1>
    <p className="mt-2 max-w-2xl text-sm text-muted-foreground">Set global safety limits for mentor replacement and pool recovery. These limits never expose payout shares or move money.</p>
    <section className="card mt-6 grid gap-5 p-5 sm:grid-cols-2">
      <label className="label">Maximum Learning Partner slots<input className="input mt-1" type="number" min={1} max={10} value={settings.max_mentor_slots} onInput={(e) => updateSetting("max_mentor_slots", e.currentTarget.value)} /></label>
      <label className="label">Maximum replacement requests<input className="input mt-1" type="number" min={0} max={20} value={settings.max_replacement_requests} onInput={(e) => updateSetting("max_replacement_requests", e.currentTarget.value)} /></label>
      <label className="label">Maximum extensions<input className="input mt-1" type="number" min={0} max={10} value={settings.max_extensions} onInput={(e) => updateSetting("max_extensions", e.currentTarget.value)} /></label>
      <label className="label">Days per extension<input className="input mt-1" type="number" min={1} max={90} value={settings.extension_days} onInput={(e) => updateSetting("extension_days", e.currentTarget.value)} /></label>
      <label className="label sm:col-span-2">Audit reason<input className="input mt-1" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why are these limits changing?" /></label>
      <div className="sm:col-span-2 flex items-center gap-3"><button className="btn-primary" disabled={busy || reason.trim().length < 5} onClick={() => void save()}>{busy ? "Saving…" : "Save controls"}</button>{message && <p className="text-sm text-muted-foreground" role="status">{message}</p>}</div>
    </section>
  </main>;
}
