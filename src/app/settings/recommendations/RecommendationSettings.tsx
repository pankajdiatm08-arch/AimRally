"use client";
import { useState } from "react";
import type { RecommendationPreferences } from "@/lib/db";

type Cadence = RecommendationPreferences["digestCadence"];

/*
 * 9 Oct: the cadence was a native <select> of four short options. As a row
 * of segmented radios every choice is visible at once, one tap away on a
 * phone, and the chosen one is a filled indigo pill — the selected-state
 * colour. Native radios (visually hidden, not removed), so arrow keys move
 * between them and the group is announced by its legend.
 */
const CADENCE: { value: Cadence; label: string }[] = [
  { value: "off", label: "Off" },
  { value: "weekly", label: "Weekly" },
  { value: "biweekly", label: "Every two weeks" },
  { value: "monthly", label: "Monthly" },
];

const TILE = "flex cursor-pointer items-start gap-3 rounded-xl border border-border p-3 hover:border-primary/40 has-[:checked]:border-primary has-[:checked]:bg-accent";
const PILL =
  "flex min-h-11 cursor-pointer items-center rounded-xl border border-input bg-card px-4 py-2 text-sm font-medium text-foreground hover:border-primary/60 " +
  "has-[:checked]:border-primary has-[:checked]:bg-primary has-[:checked]:font-bold has-[:checked]:text-primary-foreground " +
  "has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand";

export default function RecommendationSettings({ initial }: { initial: RecommendationPreferences }) {
  const [v, setV] = useState(initial);
  const [msg, setMsg] = useState("");

  async function save() {
    setMsg("Saving…");
    const r = await fetch("/api/recommendations/preferences", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(v),
    });
    const j = await r.json();
    setMsg(j.ok ? "Saved." : j.error?.message ?? "Could not save.");
  }

  return (
    <div className="card space-y-5 p-6">
      <label className={TILE}>
        <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-brand" checked={v.enabled} onChange={(e) => setV({ ...v, enabled: e.target.checked })} />
        <span>
          <strong>Personalise my learning suggestions</strong>
          <span className="mt-1 block text-sm text-muted-foreground">Uses your saved interests and searches.</span>
        </span>
      </label>

      <label className={TILE}>
        <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-brand" checked={v.behaviorSignalsEnabled} onChange={(e) => setV({ ...v, behaviorSignalsEnabled: e.target.checked })} />
        <span>
          <strong>Use my recommendation feedback</strong>
          {/* The privacy promise is kept; only the wording got shorter. */}
          <span className="mt-1 block text-sm text-muted-foreground">Optional. What you open, save, dismiss or join can tune your suggestions. We never infer sensitive traits or your state of mind.</span>
        </span>
      </label>

      <fieldset id="cadence">
        <legend className="label">Quiet digest cadence</legend>
        <div className="flex flex-wrap gap-2">
          {CADENCE.map((o) => (
            <label key={o.value} className={PILL}>
              <input
                type="radio"
                name="digestCadence"
                value={o.value}
                className="sr-only"
                checked={v.digestCadence === o.value}
                onChange={() => setV({ ...v, digestCadence: o.value })}
              />
              {o.label}
            </label>
          ))}
        </div>
      </fieldset>

      <div>
        <label className="label" htmlFor="maxCards">Maximum suggestions per digest</label>
        <input id="maxCards" type="number" className="input max-w-28" min={2} max={12} value={v.maxCards} onChange={(e) => setV({ ...v, maxCards: Number(e.target.value) || 6 })} />
      </div>

      <label className={TILE}>
        <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-brand" checked={v.quietMode} onChange={(e) => setV({ ...v, quietMode: e.target.checked })} />
        <span>
          <strong>Quiet mode</strong>
          <span className="mt-1 block text-sm text-muted-foreground">No endless scroll, no autoplay, and nothing you have dismissed.</span>
        </span>
      </label>

      <button className="btn-primary" onClick={save}>Save preferences</button>
      {msg && <p role="status" className="text-sm font-semibold text-foreground">{msg}</p>}
    </div>
  );
}
