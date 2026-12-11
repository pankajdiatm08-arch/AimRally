"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import FormError from "@/components/common/FormError";
import DomainArtwork from "@/components/discovery/DomainArtwork";
import SheetSelect from "@/components/ui/SheetSelect";
import StepHeading from "../StepHeading";

type Vertical = { key: string; label: string };
type Cadence = "daily" | "weekly" | "fortnightly";

/** Rupees in the form, integer paise on the wire. Converted once, here. */
const toPaise = (rupees: string): number => Math.round(Number(rupees || "0") * 100);

/** `datetime-local` gives wall-clock with no zone; the server needs an instant. */
function toIsoWithOffset(local: string): string {
  return new Date(local).toISOString();
}

/**
 * I4 — one definition, N independently-scheduled classes.
 *
 * No refund-tier step here, unlike the single-class form: `create_series`
 * takes no tier parameter, so every occurrence sells under whatever the
 * platform default already resolves to — exactly what happens for any
 * ordinary class that never gets a tier set explicitly.
 */
export default function NewSeriesForm({
  verticals, defaultVertical,
}: {
  verticals: Vertical[];
  defaultVertical: string;
}) {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [verticalKey, setVerticalKey] = useState(defaultVertical || verticals[0]?.key || "");
  const [cadence, setCadence] = useState<Cadence>("weekly");
  const [occurrences, setOccurrences] = useState(6);
  const [pricingChoice, setPricingChoice] = useState<"free" | "paid" | null>(null);
  const free = pricingChoice === "free";
  const [priceRupees, setPriceRupees] = useState("499");
  const [firstLocal, setFirstLocal] = useState("");
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [floorLearners, setFloorLearners] = useState(2);
  const [capacity, setCapacity] = useState(20);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trackLabel = verticals.find((vertical) => vertical.key === verticalKey)?.label ?? "";
  const titlePlaceholder = verticalKey.toLowerCase().includes("sdet")
    ? "SDET — weekly test automation practice"
    : /bpsc|ssc|bank|upsc|gate|jee|neet|cuet|bhu|exam/i.test(verticalKey)
      ? `${trackLabel || "Exam"} — weekly practice series`
      : trackLabel ? `${trackLabel} — weekly practice series` : "Describe the outcome this series will build";

  /**
   * ⚠️  SAME BUG AS NewSessionForm, SAME FIX — see the long note there.
   *
   *     Resolving the zone during render also runs it on the server, and
   *     WebKit answers `Asia/Calcutta` where Node answers `Asia/Kolkata`,
   *     so the rendered string differs and hydration fails on iOS only.
   *     This form was not in the screenshot set that caught it, which is
   *     why it is fixed here rather than after the next report.
   */
  const [viewerTz, setViewerTz] = useState<string | null>(null);
  useEffect(() => {
    setViewerTz(Intl.DateTimeFormat().resolvedOptions().timeZone);
  }, []);
  // Matches createSeriesSchema's own cap — see validation.ts for why 149,
  // not the ordinary 160: room for the "— 1 of N" suffix on every class.
  const titleTooLong = title.length > 149;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const res = await fetch("/api/series", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          verticalKey,
          cadence,
          occurrences,
          pricePaise: free ? 0 : toPaise(priceRupees),
          firstAt: toIsoWithOffset(firstLocal),
          durationMinutes,
          // Client-only path; the fallback keeps a null out of a non-nullable
          // canonical-zone column.
          timezone: viewerTz ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
          floorLearners,
          capacity,
        }),
      });
      const json = await res.json();
      if (!json.ok) { setError(json.error.message); return; }

      const firstSessionId = json.data.firstSessionId as string | null;
      router.push(firstSessionId ? `/sessions/${firstSessionId}` : "/mentor");
    } catch {
      // No message on a network failure before (9 Oct 2026).
      setError("Could not reach the server. Check your classes before trying again.");
    } finally { setBusy(false); }
  }

  return (
    // Numbered white sections, one decision each (design-system pass, 9 Oct),
    // on the page's indigo SectionPanel. Field ids and the single submit are unchanged.
    <form onSubmit={submit} className="space-y-5">
      <section className="card overflow-hidden p-0">
        {/* The chosen track's own rule, live as the track changes. */}
        {verticalKey && (
          <DomainArtwork
            rule
            verticalKey={verticalKey}
            verticalLabel={verticals.find((v) => v.key === verticalKey)?.label ?? ""}
          />
        )}
        <div className="p-5">
          <StepHeading step={1} title="About the series">
            One title and track for every class in it.
          </StepHeading>

          <div className="mt-4 space-y-4">
            <div>
              <label className="label" htmlFor="title">Title</label>
              <input id="title" className="input" value={title} maxLength={149} required
                onChange={(e) => setTitle(e.target.value)}
                placeholder={titlePlaceholder} />
              <p className="mt-1 text-sm text-muted-foreground">
                Each class is numbered automatically: &ldquo;{title || "Your title"} — 1 of {occurrences}&rdquo;, and so on.
              </p>
            </div>

            <div>
              <label className="label" htmlFor="verticalKey">Track</label>
              {/* A bottom sheet on a phone, the native select from 640px up.
                  Same id, same controlled state. */}
              <SheetSelect
                id="verticalKey"
                label="Track"
                required
                value={verticalKey}
                onValueChange={setVerticalKey}
                groups={[{ options: verticals.map((v) => ({ value: v.key, label: v.label })) }]}
              />
            </div>
          </div>
        </div>
      </section>

      <section className="card p-5">
        <StepHeading step={2} title="Schedule">
          How often it repeats, how many classes, and when the first one starts.
        </StepHeading>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="cadence">How often</label>
            <SheetSelect
              id="cadence"
              label="How often"
              value={cadence}
              onValueChange={(next) => setCadence(next as Cadence)}
              groups={[{ options: [
                { value: "daily", label: "Daily" },
                { value: "weekly", label: "Weekly" },
                { value: "fortnightly", label: "Fortnightly" },
              ] }]}
            />
          </div>
          <div>
            <label className="label" htmlFor="occurrences">Number of classes</label>
            <input id="occurrences" className="input" type="number" min={2} max={52}
              value={occurrences}
              onChange={(e) => setOccurrences(Math.min(52, Math.max(2, Number(e.target.value) || 2)))} />
          </div>
          <div>
            <label className="label" htmlFor="when">First class starts</label>
            <input id="when" className="input" type="datetime-local" required
              value={firstLocal} onChange={(e) => setFirstLocal(e.target.value)} />
            <p className="mt-1 text-sm text-muted-foreground">
              Your timezone: {viewerTz ?? "detecting…"}
            </p>
          </div>
          <div>
            <label className="label" htmlFor="duration">Duration (minutes)</label>
            <input id="duration" className="input" type="number" min={10} max={480}
              value={durationMinutes}
              onChange={(e) => setDurationMinutes(Number(e.target.value) || 60)} />
          </div>
        </div>
      </section>

      {/* Money stays plain: a white section and the existing fields, no tint. */}
      <section className="card p-5">
        <StepHeading step={3} title="Price">
          Keep it free, or set a price for each class.
        </StepHeading>

        <fieldset className="mt-3">
          <legend className="sr-only">Choose whether this series is free or paid</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border p-3 text-sm font-semibold text-foreground">
              <input type="radio" name="pricing" value="free" checked={pricingChoice === "free"}
                onChange={() => setPricingChoice("free")}
                className="h-5 w-5 accent-[hsl(var(--primary))]" />
              Free series
            </label>
            <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border p-3 text-sm font-semibold text-foreground">
              <input type="radio" name="pricing" value="paid" checked={pricingChoice === "paid"}
                onChange={() => setPricingChoice("paid")}
                className="h-5 w-5 accent-[hsl(var(--primary))]" />
              Paid series
            </label>
          </div>
          {pricingChoice === null && (
            <p className="mt-2 text-sm text-muted-foreground">Choose one before publishing.</p>
          )}
          {pricingChoice === "free" ? (
            <p className="mt-2 text-sm text-muted-foreground">
              No payment step for any class in the series.
            </p>
          ) : pricingChoice === "paid" ? (
            <div className="mt-3">
              <label className="label" htmlFor="price">Price per class (₹)</label>
              <input id="price" className="input" type="number" min={1} step={1}
                value={priceRupees} onChange={(e) => setPriceRupees(e.target.value)} />
              <p className="mt-1 text-sm text-muted-foreground">
                Charged per class. Learners can buy one class or all the rest at once.
              </p>
            </div>
          ) : null}
        </fieldset>
      </section>

      <section className="card p-5">
        <StepHeading step={4} title="Seats">
          Each class runs once its own minimum have joined.
        </StepHeading>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="floor">Minimum learners (per class)</label>
            <input id="floor" className="input" type="number" min={1} max={100}
              value={floorLearners}
              onChange={(e) => setFloorLearners(Number(e.target.value) || 1)} />
          </div>
          <div>
            <label className="label" htmlFor="capacity">Capacity (per class)</label>
            <input id="capacity" className="input" type="number" min={1} max={500}
              value={capacity} onChange={(e) => setCapacity(Number(e.target.value) || 20)} />
          </div>
        </div>
      </section>

      {titleTooLong && (
        <p className="notice-warning font-semibold">
          Keep the title to 149 characters, to leave room for &ldquo;— 1 of {occurrences}&rdquo;.
        </p>
      )}

      {error && <FormError>{error}</FormError>}

      <button type="submit" className="btn-primary w-full"
        disabled={busy || pricingChoice === null || title.length < 3 || titleTooLong || !firstLocal}>
        {busy ? "Publishing…" : `Publish ${occurrences} classes`}
      </button>
    </form>
  );
}
