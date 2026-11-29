"use client";
import { useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, ShieldCheck } from "lucide-react";
import FormError from "@/components/common/FormError";
import Avatar from "@/components/media/Avatar";
import { useTerms } from "@/components/terminology/TerminologyProvider";
import SheetSelect from "@/components/ui/SheetSelect";
import { INSTRUCTION_LABEL, INSTRUCTION_LANGUAGES } from "@/config/instruction";

type Props = {
  preferredPartnerId: string | null;
  preferredPartnerName: string | null;
  /** From the document review only; the seal is drawn from this and nothing else. */
  preferredPartnerVerifiedTitle?: string | null;
  /** Already resolved by `avatarUrlsFor` on the server; null is the normal case. */
  preferredPartnerImageUrl?: string | null;
  preferredDurationMinutes?: number;
};

const KIND_OPTIONS = [
  ["onboarding_readiness", "Starting a new role", "Prepare for the first 30–60 days, communication and skill gaps."],
  ["career_advisory", "Career decision", "Compare paths, prepare a transition or create a practical action plan."],
  ["mock_interview", "Mock interview", "Practise an interview using public role information and receive feedback."],
  ["portfolio_review", "Portfolio or résumé review", "Review work you own and may legally share."],
] as const;

/** The number on a SOLID indigo chip that opens each section (colour pass, 9 Oct). A reading aid, so hidden from the heading's name. */
function StepNumber({ step }: { step: number }) {
  return (
    <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-primary text-sm font-bold text-primary-foreground">
      {step}
    </span>
  );
}

/** A numbered section opening: the number, then the heading and its one line. */
function StepHeading({ step, title, children }: { step: number; title: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <StepNumber step={step} />
      <div className="min-w-0">
        <h2 className="text-lg font-bold leading-tight">{title}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{children}</p>
      </div>
    </div>
  );
}

export default function AdvisoryRequestForm({ preferredPartnerId, preferredPartnerName, preferredPartnerVerifiedTitle = null, preferredPartnerImageUrl = null, preferredDurationMinutes = 45 }: Props) {
  const terms = useTerms();
  const router = useRouter();
  const [kind, setKind] = useState<(typeof KIND_OPTIONS)[number][0]>("onboarding_readiness");
  const [visibility, setVisibility] = useState<"selected_partner" | "verified_partners">(
    preferredPartnerId ? "selected_partner" : "verified_partners"
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const timezone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata", []);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const desiredLocal = String(form.get("desiredStartAt") ?? "");
      const rupees = Number(form.get("budgetRupees") ?? 0);
      const response = await fetch("/api/advisory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind,
          title: String(form.get("title") ?? ""),
          goal: String(form.get("goal") ?? ""),
          contextSummary: String(form.get("contextSummary") ?? "") || undefined,
          preferredPartnerId: visibility === "selected_partner" ? preferredPartnerId : null,
          joiningDate: String(form.get("joiningDate") ?? "") || null,
          desiredStartAt: desiredLocal ? new Date(desiredLocal).toISOString() : null,
          timezone,
          language: String(form.get("language") ?? "en"),
          mode: String(form.get("mode") ?? "video"),
          durationMinutes: Number(form.get("durationMinutes") ?? 45),
          budgetMaxPaise: Number.isFinite(rupees) ? Math.max(0, Math.round(rupees * 100)) : 0,
          visibility,
          confidentialityAcknowledged: form.get("confidentialityAcknowledged") === "on",
        }),
      });
      const json = await response.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Could not create the request.");
      router.push(`/advisory/${json.data.id}`);
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    // White sections, one decision each (design-system pass, 9 Oct), on the
    // page's indigo SectionPanel. Every `name`, `id` and the submit are unchanged.
    <form onSubmit={submit} className="space-y-5">
      <section className="card p-5">
        <StepHeading step={1} title="What you need">
          Describe the outcome and the skills involved, not private company details.
        </StepHeading>

        <div className="mt-4 space-y-4">
          <fieldset>
            <legend className="label">What kind of guidance do you need?</legend>
            <div className="mt-2 grid gap-3 sm:grid-cols-2">
              {KIND_OPTIONS.map(([value, label, description]) => (
                // The radio is visually hidden, so the CARD carries its focus
                // ring (`focus-within`) and its checked state in a shape too:
                // a tick, not only a coloured edge.
                <label key={value} className={`relative cursor-pointer rounded-2xl border p-4 pr-10 transition focus-within:ring-2 focus-within:ring-ring/40 ${kind === value ? "border-primary bg-accent" : "border-input bg-card hover:border-primary/60"}`}>
                  <input className="sr-only" type="radio" name="kind" value={value} checked={kind === value} onChange={() => setKind(value)} />
                  {kind === value && <CheckCircle2 aria-hidden className="absolute right-3 top-3 h-5 w-5 text-primary" />}
                  <span className="font-bold text-foreground">{label}</span>
                  <span className={`mt-1 block text-sm ${kind === value ? "text-accent-foreground" : "text-muted-foreground"}`}>{description}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <div>
            <label className="label" htmlFor="advisory-title">Outcome you want</label>
            {/* A short example in the box, the instruction below it (14 Oct review:
                the long example was cut off in a single-line box on a phone). */}
            <input id="advisory-title" name="title" className="input" maxLength={160} required placeholder="e.g. Ready for a new role" aria-describedby="advisory-title-help" />
            <p id="advisory-title-help" className="mt-1 text-sm text-muted-foreground">Describe the outcome you want help preparing for.</p>
          </div>

          <div>
            <label className="label" htmlFor="advisory-goal">What should be different after the conversation?</label>
            <textarea id="advisory-goal" name="goal" className="input min-h-32" minLength={10} maxLength={1200} required placeholder="Describe the decision, practice or action plan you want—not private company details." />
          </div>

          <div>
            <label className="label" htmlFor="advisory-context">General context (optional)</label>
            <textarea id="advisory-context" name="contextSummary" className="input min-h-24" maxLength={1200} placeholder="Example: Starting my first job next month. I want to speak up in meetings and plan my first few weeks well." />
            <p className="mt-1 text-sm text-muted-foreground">Do not name confidential projects, clients, unreleased products or internal systems.</p>
          </div>
        </div>
      </section>

      <section className="card p-5">
        <StepHeading step={2} title="Timing, format and budget">
          When it would help, how you want to talk, and the most you would pay.
        </StepHeading>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="joining-date">Joining / transition date (optional)</label>
            <input id="joining-date" name="joiningDate" type="date" className="input" />
          </div>
          <div>
            <label className="label" htmlFor="desired-start">Preferred conversation time (optional)</label>
            <input id="desired-start" name="desiredStartAt" type="datetime-local" className="input" />
          </div>
          {/* Bottom sheets on a phone, native selects from 640px up
              (SheetSelect). Same ids and names, read by FormData as before. */}
          <div>
            <label className="label" htmlFor="advisory-duration">Duration</label>
            <SheetSelect
              id="advisory-duration"
              name="durationMinutes"
              label="Duration"
              defaultValue={String(preferredDurationMinutes)}
              groups={[{ options: [
                { value: "30", label: "30 minutes" },
                { value: "45", label: "45 minutes" },
                { value: "60", label: "60 minutes" },
                { value: "90", label: "90 minutes" },
              ] }]}
            />
          </div>
          <div>
            <label className="label" htmlFor="advisory-budget">Maximum budget (₹, 0 means free only)</label>
            <input id="advisory-budget" name="budgetRupees" type="number" min={0} step="1" className="input" defaultValue="999" />
          </div>
          <div>
            <label className="label" htmlFor="advisory-language">{INSTRUCTION_LABEL}</label>
            <SheetSelect
              id="advisory-language"
              name="language"
              label={INSTRUCTION_LABEL}
              defaultValue="en"
              groups={[{ options: INSTRUCTION_LANGUAGES.map((l) => ({ value: l.code, label: l.label })) }]}
            />
          </div>
          <div>
            <label className="label" htmlFor="advisory-mode">Format</label>
            <SheetSelect
              id="advisory-mode"
              name="mode"
              label="Format"
              defaultValue="video"
              groups={[{ options: [
                { value: "video", label: "Video" },
                { value: "audio", label: "Audio" },
                { value: "text", label: "Text-based review" },
              ] }]}
            />
          </div>
        </div>
      </section>

      {/* The fieldset IS the section, so its legend is the heading. Only the
          words "Who may respond?" are in it, so the group's accessible name
          is unchanged: the number is aria-hidden and the one line sits
          outside. A floated legend sits inside the card instead of notching
          its border. */}
      <fieldset className="card p-5">
        <legend className="float-left flex w-full items-center gap-3">
          <StepNumber step={3} />
          <span className="text-lg font-bold leading-tight">Who may respond?</span>
        </legend>
        <p className="clear-left pl-12 pt-1 text-sm text-muted-foreground">
          Choose one {terms.partnerLower}, or let any good fit pick it up.
        </p>
        {/* The person, as a face. Outside the radio's <label> on purpose, so
            the radio's accessible name stays "Only <name>". */}
        {preferredPartnerId && (
          <div className="mt-4 flex items-center gap-3 rounded-xl border border-primary/15 bg-accent p-3">
            <Avatar
              name={preferredPartnerName ?? terms.partner}
              userId={preferredPartnerId}
              size="md"
              verified={Boolean(preferredPartnerVerifiedTitle)}
              verifiedTitle={preferredPartnerVerifiedTitle}
              imageUrl={preferredPartnerImageUrl}
            />
            <div className="min-w-0">
              <p className="font-semibold text-foreground">{preferredPartnerName ?? `This ${terms.partnerLower}`}</p>
              {preferredPartnerVerifiedTitle && (
                <p className="text-sm text-accent-foreground">{preferredPartnerVerifiedTitle}</p>
              )}
            </div>
          </div>
        )}
        <div className="mt-3 space-y-1">
          {preferredPartnerId && (
            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-foreground">
              <input type="radio" className="h-5 w-5 shrink-0 accent-[hsl(var(--primary))]" checked={visibility === "selected_partner"} onChange={() => setVisibility("selected_partner")} />
              <span>Only <strong>{preferredPartnerName ?? `this ${terms.partnerLower}`}</strong></span>
            </label>
          )}
          <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-foreground">
            <input type="radio" className="h-5 w-5 shrink-0 accent-[hsl(var(--primary))]" checked={visibility === "verified_partners"} onChange={() => setVisibility("verified_partners")} />
            <span>Any verified {terms.partnerLower} who is a good fit</span>
          </label>
        </div>
      </fieldset>

      {/* Needs action, so the urgent tint; the agreement itself at full ink. */}
      <label className="flex cursor-pointer gap-3 rounded-2xl border border-urgent/30 bg-urgent/10 p-4 text-sm text-foreground">
        <input name="confidentialityAcknowledged" type="checkbox" required className="mt-0.5 h-5 w-5 shrink-0 accent-[hsl(var(--primary))]" />
        <span>
          <strong className="flex items-center gap-1 text-urgent"><ShieldCheck className="h-4 w-4" aria-hidden /> Keep the conversation IP-safe</strong>
          I will discuss general skills, public role information and my own experience. I will not share employer/client secrets, internal project documents, source code, credentials, customer data or undisclosed interview material.
        </span>
      </label>

      {error && <FormError>{error}</FormError>}
      <button className="btn-primary w-full sm:w-auto" disabled={busy}>{busy ? "Creating…" : `Request an ${terms.advisor}`}</button>
    </form>
  );
}
