"use client";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { BookOpen, GraduationCap, UserRound } from "lucide-react";
import BackLink from "@/components/common/BackLink";
import TopicPicker from "@/components/common/TopicPicker";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import SheetSelect, { type SheetGroup } from "@/components/ui/SheetSelect";
import type { Vertical } from "@/lib/config/flags";
import { fieldOptions } from "@/lib/landing/fieldChoice";
import FormError from "@/components/common/FormError";
import { requestApi } from "@/lib/api/client";

import { useTerms } from "@/components/terminology/TerminologyProvider";

const SERVICE = [
  { value: "selected_not_joined", label: "Selected, not yet joined" },
  { value: "serving", label: "Serving government employee" },
  { value: "retired", label: "Retired" },
  { value: "private", label: "Private sector" },
  { value: "student", label: "Student" },
];

/**
 * The tracks under the SAME field headings the landing page uses (A19).
 * `fieldOptions` leaves out the catch-all track, so anything it did not place
 * goes under "Something else" — every track that could be chosen before is
 * still offered.
 */
function domainGroups(verticals: Vertical[]): SheetGroup[] {
  const groups: SheetGroup[] = fieldOptions(verticals).map((o) => ({
    label: o.label,
    options: o.tracks.map((t) => ({ value: t.key, label: t.label })),
  }));
  const placed = new Set(groups.flatMap((g) => g.options.map((o) => o.value)));
  const rest = verticals.filter((v) => !placed.has(v.key)).map((v) => ({ value: v.key, label: v.label }));
  return rest.length ? [...groups, { label: "Something else", options: rest }] : groups;
}

// `initialName` (A13): the name given at sign-up, so it is not asked for twice.
export default function JoinMentor({
  initialName = "",
  mode = "documents",
}: {
  initialName?: string;
  /** 306: what happens after this form — verification, approval, or teaching at once. */
  mode?: "documents" | "approval" | "instant";
} = {}) {
  const terms = useTerms();
  const router = useRouter();
  const [verticals, setVerticals] = useState<Vertical[]>([]);
  const [form, setForm] = useState({
    fullName: initialName, domain: "", bio: "",
    serviceStatus: "selected_not_joined",
    preferredLanguage: "hi" as "en" | "hi" | "bn",
    timezone: "Asia/Kolkata",
  });
  /** Free text. Saved after the application, which needs a session. */
  const [topics, setTopics] = useState<string[]>([]);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const groups = useMemo(() => domainGroups(verticals), [verticals]);

  useEffect(() => {
    setForm((f) => ({
      ...f,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata",
    }));
    fetch("/api/config").then((r) => r.json()).then((j) => {
      if (j.ok) {
        setVerticals(j.data.verticals);
        if (j.data.verticals[0]) setForm((f) => ({ ...f, domain: j.data.verticals[0].key }));
      }
    }).catch(() => {});
  }, []);

  async function submit() {
    setBusy(true); setErr("");
    try {
      const result = await requestApi<{ nextStep: string }>("/api/register/mentor", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      if (!result.ok) {
        setErr(result.message);
        return;
      }

      // Saved after the application exists. Optional, so a failure here
      // must not block an application that already succeeded.
      if (topics.length > 0) {
        await fetch("/api/topics", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ role: "mentor", topics }),
        }).catch(() => {});
      }

      router.push(result.data.nextStep);
    } finally { setBusy(false); }
  }

  /* 9 Oct colour pass: a brand band (a person setting themselves up), the two
     sections on brand panels with their fields in white cards, then the one
     primary action. The h1 text is unchanged. */
  return (
    <div className="mx-auto max-w-2xl py-8">
      <PageHeader
        back={<BackLink href="/" label="Back to home" />}
        tone="brand"
        icon={GraduationCap}
        eyebrow={terms.partner}
        title={<>Apply as a {terms.partner}</>}
        description="We check your qualification before your first class. Your learner account stays as it is."
      />

      <div className="space-y-6">
      <SectionPanel
        tone="brand"
        icon={UserRound}
        title="About you"
        description={`Your name as ${terms.learnersLower} will see it.`}
      >
      <div className="card space-y-4 p-5 sm:p-6">
        <div>
          <label className="label" htmlFor="mname">Your name</label>
          <input id="mname" className="input" value={form.fullName}
            onChange={(e) => setForm({ ...form, fullName: e.target.value })} />
        </div>

      </div>
      </SectionPanel>

      <SectionPanel
        tone="brand"
        icon={BookOpen}
        title="What you will teach"
        description="The track we verify you in, and the topics you teach inside it."
      >
      <div className="card space-y-4 p-5 sm:p-6">
        <div>
          <label className="label" htmlFor="domain">Exam / domain</label>
          {/* A bottom sheet on a phone, native from 640px, grouped under the
              landing page's field headings (A19). Controlled, so `form.domain`
              (defaulted to the first track when the config arrives) stays the
              one source of truth. */}
          <SheetSelect
            id="domain"
            label="Exam / domain"
            value={form.domain}
            onValueChange={(domain) => setForm((f) => ({ ...f, domain }))}
            groups={groups}
          />
          {/* One domain per application, on purpose: each is verified
              separately against its own evidence. Applying for a second
              is a second application, and it does not disturb the first. */}
          <p className="mt-1 text-sm text-muted-foreground">
            One track at a time. Once it is approved, you can apply for another.
          </p>
        </div>

        {/* The domain above is the verified claim. Topics are what you
            actually teach — free text, no verification, and the reason
            somebody can offer "pointers in C" without us running a C track. */}
        <TopicPicker
          value={topics}
          onChange={setTopics}
          label="What do you teach? (optional)"
          hint={`Type anything. These help ${terms.learnersLower} find you and are not verified.`}
        />

        <div>
          <label className="label" htmlFor="svc">Service status</label>
          <SheetSelect
            id="svc"
            label="Service status"
            value={form.serviceStatus}
            onValueChange={(serviceStatus) => setForm((f) => ({ ...f, serviceStatus }))}
            groups={[{ options: SERVICE }]}
          />
          {form.serviceStatus === "serving" && (
            // A warning that needs action, not a failure: urgent, the same
            // treatment VerifyForm gives the identical notice.
            <div className="notice-warning mt-2">
              <strong>Conduct rules may apply.</strong> Serving government staff
              may need prior sanction before paid work. You&apos;ll be asked for a
              sanction letter during verification.
            </div>
          )}
        </div>

        <div>
          <label className="label" htmlFor="bio">Short bio (optional)</label>
          <textarea id="bio" className="input" rows={3} value={form.bio}
            onChange={(e) => setForm({ ...form, bio: e.target.value })} />
        </div>
      </div>
      </SectionPanel>

        <button className="btn-primary w-full" onClick={submit}
          disabled={busy || !form.fullName}>
          {busy ? "Submitting…" : mode === "instant" ? "Start teaching" : mode === "approval" ? "Send application" : "Continue to verification"}
        </button>
        {err && <FormError>{err}</FormError>}
      </div>
    </div>
  );
}
