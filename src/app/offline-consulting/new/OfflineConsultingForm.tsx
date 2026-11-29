"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Calculator, MapPin, ShieldCheck } from "lucide-react";
import { rupees } from "@/lib/format/money";
import { useTerms } from "@/components/terminology/TerminologyProvider";
import FormError from "@/components/common/FormError";
import SheetSelect from "@/components/ui/SheetSelect";

const COSTS = [
  ["professionalFeeRupees", "Professional fee", "Time, preparation and delivery"],
  ["transportRupees", "Transport", "Local travel, rail or airfare"],
  ["accommodationRupees", "Accommodation", "Only when an overnight stay is needed"],
  ["venueRupees", "Venue", "Classroom, coworking or training space"],
  ["equipmentRentalRupees", "Equipment rental", "Tools, projector or demonstration kit"],
  ["consumablesRupees", "Consumables", "Materials used during the engagement"],
  ["maintenanceRupees", "Maintenance", "Approved setup or equipment upkeep"],
  ["contingencyRupees", "Contingency", "Visible buffer, not a hidden charge"],
] as const;

/** A numbered section opening: the number on a SOLID indigo chip (colour pass, 9 Oct), then the heading and its one line. */
function StepHeading({ step, title, children }: { step: number; title: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-primary text-sm font-bold text-primary-foreground">{step}</span>
      <div className="min-w-0">
        <h2 className="text-lg font-bold leading-tight">{title}</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{children}</p>
      </div>
    </div>
  );
}

type Values = Record<(typeof COSTS)[number][0], number>;
const INITIAL = Object.fromEntries(COSTS.map(([key]) => [key, 0])) as Values;

export default function OfflineConsultingForm({ preferredPartnerId, costPlannerEnabled }: { preferredPartnerId: string | null; costPlannerEnabled: boolean }) {
  const terms = useTerms();
  const router = useRouter();
  const [visibility, setVisibility] = useState<"selected_partner" | "verified_partners">(preferredPartnerId ? "selected_partner" : "verified_partners");
  const [costs, setCosts] = useState<Values>(INITIAL);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const timezone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata", []);
  const totalPaise = costPlannerEnabled ? Object.values(costs).reduce((sum, value) => sum + Math.max(0, Math.round(value * 100)), 0) : 0;

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    const form = new FormData(event.currentTarget);
    try {
      const startsLocal = String(form.get("startsAt") ?? "");
      const response = await fetch("/api/offline-consulting", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          preferredPartnerId: visibility === "selected_partner" ? preferredPartnerId : null,
          title: String(form.get("title") ?? ""), outcome: String(form.get("outcome") ?? ""),
          cityCode: String(form.get("cityCode") ?? ""), cityLabel: String(form.get("cityLabel") ?? ""),
          areaLabel: String(form.get("areaLabel") ?? "") || null, venueType: String(form.get("venueType") ?? "other_public"),
          startsAt: new Date(startsLocal).toISOString(), timezone,
          durationMinutes: Number(form.get("durationMinutes") ?? 90), capacity: Number(form.get("capacity") ?? 1),
          visibility,
          professionalFeePaise: costPlannerEnabled ? Math.round(costs.professionalFeeRupees * 100) : 0,
          transportPaise: costPlannerEnabled ? Math.round(costs.transportRupees * 100) : 0,
          accommodationPaise: costPlannerEnabled ? Math.round(costs.accommodationRupees * 100) : 0,
          venuePaise: costPlannerEnabled ? Math.round(costs.venueRupees * 100) : 0,
          equipmentRentalPaise: costPlannerEnabled ? Math.round(costs.equipmentRentalRupees * 100) : 0,
          consumablesPaise: costPlannerEnabled ? Math.round(costs.consumablesRupees * 100) : 0,
          maintenancePaise: costPlannerEnabled ? Math.round(costs.maintenanceRupees * 100) : 0,
          contingencyPaise: costPlannerEnabled ? Math.round(costs.contingencyRupees * 100) : 0,
          costResponsibilityNote: costPlannerEnabled ? (String(form.get("costResponsibilityNote") ?? "") || null) : null,
          logisticsNote: String(form.get("logisticsNote") ?? "") || null,
          safetyAcknowledged: form.get("safetyAcknowledged") === "on",
        }),
      });
      const json = await response.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Could not create the invitation.");
      router.push(`/offline-consulting/${json.data.id}`); router.refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not reach the server."); }
    finally { setBusy(false); }
  }

  return (
    // White sections, each opening with a sentence-case heading and one line
    // (design-system pass, 9 Oct), on the page's indigo SectionPanel. Every `name`, `id` and `htmlFor` is
    // unchanged; the "1 ·" step eyebrows became a number chip plus an h2.
    <form onSubmit={submit} className="space-y-5">
      <section className="card p-5">
        <StepHeading step={1} title="Outcome and location">What people will learn, and roughly where. Never an exact address.</StepHeading>
        <div className="mt-4 space-y-4">
          <div><label className="label" htmlFor="offline-title">What should learners be able to do afterwards?</label><input id="offline-title" name="title" className="input" minLength={5} maxLength={160} required placeholder="e.g. Hands-on solar site survey" /></div>
          <div><label className="label" htmlFor="offline-outcome">Learning outcome and agenda</label><textarea id="offline-outcome" name="outcome" className="input min-h-32" minLength={10} maxLength={1600} required placeholder="Describe the public, transferable skills and activities. Do not include a home address, phone number, private link or employer-confidential details." /></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div><label className="label" htmlFor="city-label">City</label><input id="city-label" name="cityLabel" className="input" minLength={2} maxLength={80} required placeholder="Pune" /></div>
            <div><label className="label" htmlFor="city-code">City code</label><input id="city-code" name="cityCode" className="input" pattern="[a-z0-9][a-z0-9_-]{1,39}" required placeholder="pune" /></div>
            <div><label className="label" htmlFor="area-label">Broad area (optional)</label><input id="area-label" name="areaLabel" className="input" maxLength={80} placeholder="Hinjewadi area—not an exact address" /></div>
            {/* A bottom sheet on a phone, the native select from 640px up
                (SheetSelect). Same id and name, read by FormData as before. */}
            <div><label className="label" htmlFor="venue-type">Public venue type</label><SheetSelect id="venue-type" name="venueType" label="Public venue type" defaultValue="training_centre" groups={[{ options: [{ value: "campus", label: "College / campus" }, { value: "coworking", label: "Coworking space" }, { value: "training_centre", label: "Training centre" }, { value: "public_library", label: "Public library" }, { value: "client_site", label: "Verified organisation site" }, { value: "other_public", label: "Other public venue" }] }]} /></div>
          </div>
          <div className="notice-info flex items-start gap-2 p-4"><MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /><p><strong>Privacy:</strong> a city and rough area are enough for now. Share the exact meeting point only with accepted participants.</p></div>
        </div>
      </section>

      <section className="card p-5">
        <StepHeading step={2} title="Date, group and response">When it happens, how many can come, and who may take it on.</StepHeading>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div><label className="label" htmlFor="offline-start">Date and time</label><input id="offline-start" name="startsAt" type="datetime-local" className="input" required /></div>
          <div><label className="label" htmlFor="offline-duration">Duration</label><SheetSelect id="offline-duration" name="durationMinutes" label="Duration" defaultValue="90" groups={[{ options: [{ value: "60", label: "60 minutes" }, { value: "90", label: "90 minutes" }, { value: "120", label: "2 hours" }, { value: "180", label: "3 hours" }, { value: "240", label: "4 hours" }, { value: "480", label: "Full day (8 hours)" }] }]} /></div>
          <div><label className="label" htmlFor="offline-capacity">Maximum learners</label><input id="offline-capacity" name="capacity" type="number" min={1} max={100} className="input" defaultValue={1} required /></div>
          <fieldset>
            <legend className="label">Who may accept?</legend>
            {preferredPartnerId && <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-foreground"><input type="radio" className="h-5 w-5 shrink-0 accent-[hsl(var(--primary))]" checked={visibility === "selected_partner"} onChange={() => setVisibility("selected_partner")} /><span>Only the selected {terms.partnerLower}</span></label>}
            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-foreground"><input type="radio" className="h-5 w-5 shrink-0 accent-[hsl(var(--primary))]" checked={visibility === "verified_partners"} onChange={() => setVisibility("verified_partners")} /><span>Any verified {terms.partnerLower} who is a fit</span></label>
          </fieldset>
        </div>
      </section>

      {/* The quoted total keeps its deep indigo panel (it was a raw Tailwind
          near-black indigo with faded pale spaced-capital labels): now
          `bg-primary` with every word in full-strength white (13.82:1). A
          quote, not a charge, so not a money screen. `rupees()` and the
          paise sum are untouched. */}
      {costPlannerEnabled ? <section className="card p-5">
        <StepHeading step={3} title="Itemise every expected cost">Zero is fine. This is a quote to agree on, not a charge.</StepHeading>
        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          {COSTS.map(([key, label, help]) => <div key={key}><label className="label" htmlFor={key}>{label} (₹)</label><input id={key} type="number" min={0} step="1" className="input" value={costs[key]} onChange={(event) => setCosts((current) => ({ ...current, [key]: Math.max(0, Number(event.target.value) || 0) }))} /><p className="mt-1 text-sm text-muted-foreground">{help}</p></div>)}
        </div>
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-primary p-4 text-primary-foreground"><div className="flex items-start gap-3"><Calculator className="mt-1 h-5 w-5 shrink-0" aria-hidden /><div><p className="text-sm font-semibold">Quoted total</p><p className="amount mt-1 text-3xl">{rupees(totalPaise)}</p></div></div><p className="max-w-md text-sm leading-relaxed">No hidden fees are added.</p></div>
        <div className="mt-4 grid gap-4 sm:grid-cols-2"><div><label className="label" htmlFor="cost-note">Who pays which cost?</label><textarea id="cost-note" name="costResponsibilityNote" className="input min-h-24" maxLength={800} placeholder={`Example: ${terms.learner} group covers venue and consumables; ${terms.partnerLower} covers local meals.`} /></div><div><label className="label" htmlFor="logistics-note">Logistics assumptions</label><textarea id="logistics-note" name="logisticsNote" className="input min-h-24" maxLength={1000} placeholder="Example: Venue should provide projector and six work benches. No exact address or contact details here." /></div></div>
      </section> : <section className="card p-5"><StepHeading step={3} title="What this invitation covers">The learning need, city and schedule. No costs are included.</StepHeading><div className="mt-4"><label className="label" htmlFor="logistics-note">Logistics assumptions</label><textarea id="logistics-note" name="logisticsNote" className="input min-h-24" maxLength={1000} placeholder="Example: Public training centre with projector and six work benches. No exact address or contact details here." /></div></section>}

      {/* Needs action, so the urgent tint; the agreement itself at full ink. */}
      <label className="flex cursor-pointer gap-3 rounded-2xl border border-urgent/30 bg-urgent/10 p-4 text-sm text-foreground"><input name="safetyAcknowledged" type="checkbox" required className="mt-0.5 h-5 w-5 shrink-0 accent-[hsl(var(--primary))]" /><span><strong className="flex items-center gap-1 text-urgent"><ShieldCheck className="h-4 w-4" aria-hidden /> Public-venue and information-safety agreement</strong>I will use a suitable public, campus or verified organisation venue; keep addresses and personal contacts out of the public request; and discuss transferable learning rather than private employer, client or project information.</span></label>

      {error && <FormError>{error}</FormError>}
      <button className="btn-primary w-full sm:w-auto" disabled={busy}>{busy ? "Creating invitation…" : "Create offline consulting invitation"}</button>
    </form>
  );
}
