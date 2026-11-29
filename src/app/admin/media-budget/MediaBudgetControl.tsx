"use client";

import { useMemo, useState } from "react";
import type { MediaBudgetSnapshot } from "@/lib/db/types";

const usd = (microusd: number) => `$${(microusd / 1_000_000).toFixed(2)}`;
const pct = (bps: number) => `${(bps / 100).toFixed(0)}%`;

export default function MediaBudgetControl({ initial }: { initial: MediaBudgetSnapshot }) {
  const [snapshot, setSnapshot] = useState(initial);
  const [budgetUsd, setBudgetUsd] = useState((initial.monthlyBudgetMicrousd / 1_000_000).toFixed(2));
  const [videoRate, setVideoRate] = useState((initial.videoMicrousdPerMinute / 1_000_000).toFixed(4));
  const [audioRate, setAudioRate] = useState((initial.audioMicrousdPerMinute / 1_000_000).toFixed(4));
  const [softPct, setSoftPct] = useState(String(initial.videoSoftLimitBps / 100));
  const [maxMinutes, setMaxMinutes] = useState(String(initial.maxReservedMinutesPerPerson));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const usedPct = useMemo(() => snapshot.monthlyBudgetMicrousd > 0
    ? Math.min(100, (snapshot.usedMicrousd / snapshot.monthlyBudgetMicrousd) * 100)
    : snapshot.usedMicrousd > 0 ? 100 : 0, [snapshot]);

  async function save() {
    setBusy(true);
    setMessage(null);
    const payload = {
      monthlyBudgetMicrousd: Math.round(Number(budgetUsd) * 1_000_000),
      videoMicrousdPerMinute: Math.round(Number(videoRate) * 1_000_000),
      audioMicrousdPerMinute: Math.round(Number(audioRate) * 1_000_000),
      videoSoftLimitBps: Math.round(Number(softPct) * 100),
      maxReservedMinutesPerPerson: Number(maxMinutes),
      reason,
    };
    try {
      const response = await fetch("/api/admin/media-budget", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await response.json() as { ok: boolean; data?: MediaBudgetSnapshot; error?: { message?: string } };
      if (!response.ok || !body.ok || !body.data) throw new Error(body.error?.message || "Unable to update the budget.");
      setSnapshot(body.data);
      setReason("");
      setMessage("Live-media budget updated and recorded in the audit log.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to update the budget.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <section className="mt-7 grid gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-label="Current live-media usage">
        <Stat label="Monthly ceiling" value={usd(snapshot.monthlyBudgetMicrousd)} />
        <Stat label="Reserved so far" value={usd(snapshot.usedMicrousd)} />
        <Stat label="Remaining" value={usd(snapshot.remainingMicrousd)} />
        <Stat label="Participant reservations" value={snapshot.participantReservations.toLocaleString("en-IN")} />
      </section>

      <section className="card mt-6 p-5" aria-labelledby="media-budget-usage-heading">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="media-budget-usage-heading" className="font-bold">Current billing month</h2>
          <span className="text-sm text-muted-foreground">{snapshot.billingMonth}</span>
        </div>
        <div className="mt-4 h-3 overflow-hidden rounded-full bg-foreground/10" aria-label={`${usedPct.toFixed(0)} percent of the configured media budget reserved`}>
          <div className="h-full rounded-full bg-primary" style={{ width: `${usedPct}%` }} />
        </div>
        <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-3">
          <div><dt className="text-muted-foreground">Video participant-minutes</dt><dd className="font-bold">{snapshot.videoReservedMinutes.toLocaleString("en-IN")}</dd></div>
          <div><dt className="text-muted-foreground">Audio participant-minutes</dt><dd className="font-bold">{snapshot.audioReservedMinutes.toLocaleString("en-IN")}</dd></div>
          <div><dt className="text-muted-foreground">Video soft limit</dt><dd className="font-bold">{pct(snapshot.videoSoftLimitBps)}</dd></div>
        </dl>
      </section>

      <section className="card mt-6 p-5" aria-labelledby="media-budget-settings-heading">
        <h2 id="media-budget-settings-heading" className="font-bold">Guardrail settings</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Rates are configurable because provider pricing can change. Confirm current provider pricing before editing. Setting the monthly ceiling to zero leaves text delivery available while refusing new metered media reservations.
        </p>
        <div className="mt-5 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          <Field id="media-budget-usd" label="Monthly ceiling (USD)" value={budgetUsd} onChange={setBudgetUsd} min="0" max="1000" step="0.01" />
          <Field id="media-video-rate" label="Video rate per participant-minute (USD)" value={videoRate} onChange={setVideoRate} min="0" max="1" step="0.0001" />
          <Field id="media-audio-rate" label="Audio rate per participant-minute (USD)" value={audioRate} onChange={setAudioRate} min="0" max="1" step="0.0001" />
          <Field id="media-soft-limit" label="Stop new video at budget (%)" value={softPct} onChange={setSoftPct} min="0" max="100" step="1" />
          <Field id="media-max-minutes" label="Maximum reserved minutes/person" value={maxMinutes} onChange={setMaxMinutes} min="10" max="480" step="1" />
          <label className="text-sm font-semibold" htmlFor="media-budget-reason">
            Change reason
            <input id="media-budget-reason" className="input mt-1 w-full" value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} placeholder="Required for the audit log" />
          </label>
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button className="btn-primary" type="button" disabled={busy || reason.trim().length < 3} onClick={save}>
            {busy ? "Saving…" : "Save budget guardrail"}
          </button>
          {message && <p className="text-sm" role="status">{message}</p>}
        </div>
      </section>
    </>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return <div className="card p-5"><p className="eyebrow">{label}</p><p className="mt-2 text-2xl font-bold">{value}</p></div>;
}

function Field({ id, label, value, onChange, min, max, step }: {
  id: string; label: string; value: string; onChange: (value: string) => void;
  min: string; max: string; step: string;
}) {
  return (
    <label className="text-sm font-semibold" htmlFor={id}>
      {label}
      <input id={id} className="input mt-1 w-full" type="number" min={min} max={max} step={step} value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}
