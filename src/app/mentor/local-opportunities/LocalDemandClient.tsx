"use client";

import { useState } from "react";
import Link from "next/link";
import { Radar, SlidersHorizontal } from "lucide-react";
import SectionPanel from "@/components/layout/SectionPanel";
import type { PartnerLocalDemandItem, PartnerLocalDiscoveryPreference } from "@/lib/db";
import { useTerms } from "@/components/terminology/TerminologyProvider";

type Props = {
  initialPreference: PartnerLocalDiscoveryPreference | null;
  initialRadar: PartnerLocalDemandItem[];
};

const split = (value: string) => [...new Set(value.split(",").map((v) => v.trim().toLowerCase()).filter(Boolean))];

export default function LocalDemandClient({ initialPreference, initialRadar }: Props) {
  const terms = useTerms();
  const [enabled, setEnabled] = useState(initialPreference?.enabled ?? false);
  const [cityCode, setCityCode] = useState(initialPreference?.cityCode ?? "");
  const [cityLabel, setCityLabel] = useState(initialPreference?.cityLabel ?? "");
  const [areaLabel, setAreaLabel] = useState(initialPreference?.areaLabel ?? "");
  const [topics, setTopics] = useState((initialPreference?.topicSlugs ?? []).join(", "));
  const [languages, setLanguages] = useState((initialPreference?.languages ?? ["english"]).join(", "));
  const [acceptsOnline, setAcceptsOnline] = useState(initialPreference?.acceptsOnline ?? true);
  const [acceptsInPerson, setAcceptsInPerson] = useState(initialPreference?.acceptsInPerson ?? false);
  const [availabilityNote, setAvailabilityNote] = useState(initialPreference?.availabilityNote ?? "");
  const [consent, setConsent] = useState(false);
  const [radar, setRadar] = useState(initialRadar);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  async function refresh() {
    const response = await fetch("/api/mentor/local-opportunities", { cache: "no-store" });
    const json = await response.json();
    if (response.ok && json.ok) setRadar(json.data.radar ?? []);
  }

  async function save() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/mentor/local-opportunities", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled,
          cityCode: cityCode.trim().toLowerCase().replace(/\s+/g, "-"),
          cityLabel: cityLabel.trim(),
          areaLabel: areaLabel.trim() || null,
          topicSlugs: split(topics),
          languages: split(languages),
          acceptsOnline,
          acceptsInPerson,
          availabilityNote: availabilityNote.trim() || null,
          consent,
        }),
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok || !json.ok) throw new Error(json.error?.message ?? "Could not save your local discovery settings.");
      setNotice(enabled ? "Local discovery is on. You see grouped interest and public requests only." : "Local discovery is off. Your settings stay private.");
      setConsent(false);
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save your settings.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
      {/* 9 Oct: the form's white card on a brand panel; the radar on a
          forming panel, because it is interest gathering near them. */}
      <SectionPanel
        tone="brand"
        icon={SlidersHorizontal}
        title="Your private matching criteria"
        description="A broad city, subjects and languages. No GPS, exact address or learner identity is used."
        actions={
          <label className="flex min-h-[2.75rem] items-center gap-2 rounded-xl bg-card px-3 text-sm font-bold">
            <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> On
          </label>
        }
      >
      <div className="card p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="City code" hint="Lower case, no spaces, for example bengaluru." value={cityCode} setValue={setCityCode} />
          <Field label="City name" hint="Shown back to you, for example Bengaluru." value={cityLabel} setValue={setCityLabel} />
          <Field label="Coarse area (optional)" hint="Neighbourhood only; never an address." value={areaLabel} setValue={setAreaLabel} />
          <Field label="Availability (optional)" hint="For example Saturday mornings." value={availabilityNote} setValue={setAvailabilityNote} />
        </div>
        <div className="mt-4">
          <Field label="Topic slugs" hint="Comma separated: sql, data-analytics, spoken-english" value={topics} setValue={setTopics} />
        </div>
        <div className="mt-4">
          <Field label="Languages" hint="Comma separated: english, hindi, tamil" value={languages} setValue={setLanguages} />
        </div>
        <fieldset className="mt-4">
          <legend className="label">Ways you can help</legend>
          <div className="mt-2 flex flex-wrap gap-4 text-sm">
            <label className="flex min-h-[2.75rem] items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={acceptsOnline} onChange={(e) => setAcceptsOnline(e.target.checked)} /> Online</label>
            <label className="flex min-h-[2.75rem] items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={acceptsInPerson} onChange={(e) => setAcceptsInPerson(e.target.checked)} /> Public-venue in person</label>
          </div>
        </fieldset>
        <label className="mt-5 flex items-start gap-3 rounded-lg border border-primary/25 bg-accent p-3 text-sm text-foreground">
          <input className="mt-1 h-4 w-4 shrink-0 accent-[hsl(var(--primary))]" type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          <span>Use these settings to show me interest near me. {terms.learner} names and exact counts stay hidden.</span>
        </label>
        <button className="btn-primary mt-4 w-full" disabled={busy || !consent} onClick={() => void save()}>{busy ? "Saving…" : "Save local discovery"}</button>
        {notice && <p className="mt-3 text-sm text-success" role="status">{notice}</p>}
        {error && <p className="mt-3 text-sm text-destructive" role="alert">{error}</p>}
      </div>
      </SectionPanel>

      {/* `!mt-0`: the grid's gap spaces the two columns; the panel-after-
          panel margin would push this one down beside the form. */}
      <SectionPanel
        className="!mt-0"
        tone="forming"
        icon={Radar}
        title="Demand radar"
        description="Rough bands only. Use them to plan a class or answer a public request."
        actions={<button className="btn-ghost bg-card" onClick={() => void refresh()}>Refresh</button>}
      >
        {radar.length === 0 ? (
          <div className="card p-6 text-center">
            <p className="font-bold">Nothing near you yet</p>
            <p className="mt-2 text-sm text-muted-foreground">Turn discovery on or widen a topic or language. A group shows once at least three people near you are interested.</p>
            <Link href="/mentor/demand" className="btn-ghost mt-4 inline-flex">See platform-wide demand</Link>
          </div>
        ) : (
          <div className="space-y-3">
            {radar.map((item) => (
              // Demand gathering near the partner: a white card with the
              // marigold edge on the forming panel, the band as a solid
              // marigold chip (ink on it, 8:1).
              <article key={`${item.kind}:${item.entityId}`} className="card border-l-4 border-l-forming-deep p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    {/* Sentence case in brand ink, not tracked-out capitals. */}
                    <p className="eyebrow">{item.kind === "offline_consulting" ? "Public consulting request" : "Learners nearby, grouped"}</p>
                    <h3 className="mt-1 text-lg font-bold">{item.title}</h3>
                    <p className="mt-1 text-sm text-foreground">{item.subtitle}</p>
                  </div>
                  <span className="chip-forming">{item.demandBand}</span>
                </div>
                <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-foreground">{item.rankReasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
                <Link href={item.href} className="btn-primary mt-4 inline-flex">Explore</Link>
              </article>
            ))}
          </div>
        )}
      </SectionPanel>
    </div>
  );
}

function Field({ label, hint, value, setValue }: { label: string; hint: string; value: string; setValue: (value: string) => void }) {
  const id = `local-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  return <div><label className="label" htmlFor={id}>{label}</label><input id={id} className="input" value={value} onChange={(e) => setValue(e.target.value)} /><p className="mt-1 text-sm text-muted-foreground">{hint}</p></div>;
}
