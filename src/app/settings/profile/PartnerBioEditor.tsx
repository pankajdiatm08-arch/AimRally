"use client";

import { useEffect, useState } from "react";
import { PenLine } from "lucide-react";
import SectionPanel from "@/components/layout/SectionPanel";
import SheetSelect from "@/components/ui/SheetSelect";
import { useTerms } from "@/components/terminology/TerminologyProvider";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE ONE PARTNER FIELD THAT IS SAFE TO SELF-EDIT
 * ═══════════════════════════════════════════════════════════════════════
 *  Reported as missing, and it was: nothing in the product could write a
 *  partner's bio. `GET /api/me` returned it, `patchMeSchema` did not accept
 *  it, and there was no form anywhere — so the paragraph the public profile
 *  page leads with could only ever be whatever was typed at registration.
 *
 *  ⚠️  DELIBERATELY ONLY THE BIO. The verified title, track and service
 *      status are all verification decisions — see `mentorBioSchema` for why
 *      each one would undo a rule enforced elsewhere. This form does not
 *      pretend they are editable and does not show them as disabled inputs
 *      either: a greyed-out field invites "how do I change this?", which is
 *      a support conversation rather than an answer.
 *
 *  ⚠️  THE SERVER DECIDES, NOT THIS COMPONENT. The bio is scanned for
 *      off-platform contact details server-side and refused there. This
 *      renders the API's own message, because "remove a UPI handle" teaches
 *      the partner something and "invalid input" does not.
 */
type VerifiedDomain = { domain: string; verifiedTitle: string };

export default function PartnerBioEditor() {
  const terms = useTerms();
  const [bio, setBio] = useState("");
  const [primaryDomain, setPrimaryDomain] = useState("");
  const [verifiedDomains, setVerifiedDomains] = useState<VerifiedDomain[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  useEffect(() => {
    fetch("/api/mentor/profile")
      .then((r) => r.json())
      .then((j) => {
        if (!j.ok) return;
        setBio(j.data.bio ?? "");
        setPrimaryDomain(j.data.primaryDomain ?? "");
        setVerifiedDomains(j.data.verifiedDomains ?? []);
      })
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, []);

  async function save() {
    setBusy(true); setMsg(""); setErr("");
    try {
      const res = await fetch("/api/mentor/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bio, primaryDomain: primaryDomain || undefined }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Could not save your bio.");
      setMsg("Saved. This is what learners see on your profile.");
    } catch (reason) {
      setErr(reason instanceof Error ? reason.message : "Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  // Nothing at all until loaded: a textarea that fills in a moment later
  // will silently discard whatever was typed into it in the meantime.
  if (!loaded) return null;

  /* 9 Oct colour pass: the heading on a brand panel, the role named by a
     solid chip in its heading row, the form in a white card. */
  return (
    <SectionPanel
      tone="brand"
      icon={PenLine}
      title="About you"
      description={`The first thing ${terms.learnersLower} read on your profile: what you cleared and what you explain well.`}
      actions={<span className="chip-brand-solid px-3 py-1">{terms.partner}</span>}
    >
    <div className="card space-y-4 p-5 sm:p-6">

      {/*
        ⚠️  THE SWITCH IS BUILT FROM PROVED TRACKS ONLY, AND ONLY APPEARS
            WHEN THERE IS SOMETHING TO CHOOSE BETWEEN.

            Skills move — manual testing to SDET, Java to .NET — so the
            headline track cannot be frozen for life. But this is a CHOICE
            among tracks already verified, never a way to declare a new one:
            adding a skill is a verification, and the link below is where
            that starts. With one credential there is nothing to pick, so the
            control is absent rather than a disabled select of one.
      */}
      {verifiedDomains.length > 1 && (
        <div>
          <label className="label" htmlFor="partner-primary-domain">Lead with</label>
          <SheetSelect
            id="partner-primary-domain"
            label="Lead with"
            value={primaryDomain}
            onValueChange={setPrimaryDomain}
            groups={[{ options: verifiedDomains.map((d) => ({ value: d.domain, label: d.verifiedTitle })) }]}
          />
          <p className="mt-1 text-sm text-muted-foreground">
            The track your profile leads with. You keep every track you have
            been verified in.
          </p>
        </div>
      )}

      <p className="text-sm text-muted-foreground">
        Moved into a new field?{" "}
        <a href="/mentor/verify" className="rounded font-semibold text-primary underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">Get verified in it</a>
        {" "}and it becomes available here.
      </p>

      <div>
        <label className="label" htmlFor="partner-bio">Your bio</label>
        <textarea
          id="partner-bio"
          className="input min-h-32"
          maxLength={1000}
          value={bio}
          onChange={(e) => setBio(e.target.value)}
          placeholder="Example: Cleared BPSC mains in 2024. I am most useful on answer structure and finishing a 15-marker in time."
        />
        <p className="mt-1 text-sm text-muted-foreground">{bio.length} / 1000</p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary" disabled={busy} onClick={() => void save()}>
          {busy ? "Saving…" : "Save bio"}
        </button>
        {msg && <p className="text-sm text-success">{msg}</p>}
        {err && <p role="alert" className="text-sm text-destructive">{err}</p>}
      </div>
    </div>
    </SectionPanel>
  );
}
