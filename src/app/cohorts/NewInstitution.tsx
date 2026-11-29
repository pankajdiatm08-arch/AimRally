"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

import { useTerms } from "@/components/terminology/TerminologyProvider";
import SheetSelect from "@/components/ui/SheetSelect";
const KINDS = [
  { value: "college", label: "College" },
  { value: "coaching_centre", label: "Coaching centre" },
  { value: "school", label: "School" },
  { value: "other", label: "Other" },
] as const;

/**
 * Register an institution.
 *
 * ⚠️  THE FORM SAYS IT ARRIVES UNVERIFIED, before the button rather than
 *     after it. Somebody filling in their college's name reasonably expects
 *     that to mean the platform now vouches for them; it does not, and
 *     finding that out from an absent listing later is worse than reading it
 *     here.
 */
export default function NewInstitution({ hasAny }: { hasAny: boolean }) {
  const terms = useTerms();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<string>("college");
  const [city, setCity] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function submit() {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch("/api/institutions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          kind,
          city: city.trim() || undefined,
          contactEmail: contactEmail.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (json.ok) {
        setOpen(false);
        setName("");
        setCity("");
        setContactEmail("");
        router.refresh();
      } else {
        setErr(json.error?.message ?? "Could not register that.");
      }
    } catch {
      setErr("Could not reach the server. Nothing was created.");
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <div className={hasAny ? "mt-4" : "card p-6"}>
        {!hasAny && (
          <p className="mb-3 text-sm">
            You do not administer an institution yet. Registering one lets you
            create cohorts and invite your own learners and {terms.partnersLower}.
          </p>
        )}
        <button className="btn-ghost text-sm" onClick={() => setOpen(true)}>
          Register an institution
        </button>
      </div>
    );
  }

  const ready = name.trim().length >= 2;

  return (
    <div className={`card p-5 ${hasAny ? "mt-4" : ""}`}>
      <h3 className="text-lg font-bold">Register an institution</h3>
      <p className="mt-1 text-sm text-muted-foreground">Your college or coaching centre, so you can run its cohorts here.</p>

      <label className="label mt-4" htmlFor="inst-name">Name</label>
      <input
        id="inst-name"
        className="input"
        value={name}
        maxLength={160}
        placeholder="Patna Science College"
        onChange={(e) => setName(e.target.value)}
      />

      <label className="label mt-4" htmlFor="inst-kind">What kind</label>
      {/* A bottom sheet on a phone, the native select from 640px up (SheetSelect). */}
      <SheetSelect
        id="inst-kind"
        label="What kind"
        value={kind}
        onValueChange={setKind}
        groups={[{ options: KINDS.map((k) => ({ value: k.value, label: k.label })) }]}
      />

      <label className="label mt-4" htmlFor="inst-city">City (optional)</label>
      <input
        id="inst-city"
        className="input"
        value={city}
        maxLength={120}
        onChange={(e) => setCity(e.target.value)}
      />

      <label className="label mt-4" htmlFor="inst-email">
        A contact address for the institution (optional)
      </label>
      <input
        id="inst-email"
        type="email"
        className="input"
        value={contactEmail}
        placeholder="office@college.example"
        onChange={(e) => setContactEmail(e.target.value)}
      />

      {/* `bg-paper-soft` was never a defined class, so this rendered with no
          fill at all. A note to read before registering: the urgent tint. */}
      <div className="mt-4 rounded-xl border border-l-4 border-urgent/30 border-l-urgent bg-urgent/10 p-3 text-sm text-foreground">
        <p>
          <strong className="text-urgent">It starts unverified.</strong>{" "}
          Staff check that it is a real organisation. Until then it works fully
          for its own members but appears in no public listing.
        </p>
        <p className="mt-2">
          A cohort organises people and shows them classes. It holds no money
          and cannot enrol anybody into a paid class — every learner still buys
          their own seat.
        </p>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <button className="btn-primary" onClick={() => void submit()} disabled={busy || !ready}>
          {busy ? "Registering…" : "Register"}
        </button>
        <button className="btn-ghost" onClick={() => setOpen(false)}>Cancel</button>
      </div>

      {err && <p role="alert" className="mt-3 text-sm text-destructive">{err}</p>}
    </div>
  );
}
