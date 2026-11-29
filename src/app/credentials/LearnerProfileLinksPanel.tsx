"use client";

import { FormEvent, useState } from "react";
import { Link2 } from "lucide-react";
import SectionPanel from "@/components/layout/SectionPanel";
import SheetSelect from "@/components/ui/SheetSelect";
import type { LearnerProfileLink, LearnerProfileLinkKind } from "@/lib/db";

type Envelope<T> = { ok: true; data: T } | { ok: false; error?: { message?: string } };

type Props = {
  initialLinks: LearnerProfileLink[];
  publicProfilesEnabled: boolean;
};

const KINDS: Array<{ value: LearnerProfileLinkKind; label: string; hint: string }> = [
  { value: "linkedin", label: "LinkedIn", hint: "Professional identity or employment history" },
  { value: "credly", label: "Credly or badge profile", hint: "Issuer-hosted badges and certifications" },
  { value: "institution", label: "School or college", hint: "Official institution profile or result page" },
  { value: "company", label: "Company profile", hint: "Public employer or apprenticeship profile" },
  { value: "github", label: "GitHub", hint: "Public work samples or a git repository" },
  { value: "kaggle", label: "Kaggle", hint: "A public dataset, notebook or competition profile" },
  { value: "youtube", label: "YouTube", hint: "A channel of recorded lectures, talks or demos" },
  { value: "researchgate", label: "ResearchGate", hint: "A publication, thesis or research profile" },
  { value: "portfolio", label: "Portfolio", hint: "Personal website, project, PhD thesis PDF or degree certificate" },
  { value: "other", label: "Other professional link", hint: "Any other relevant HTTPS source" },
];

function trustLabel(status: LearnerProfileLink["verificationStatus"]) {
  if (status === "verified") return "Link reviewed";
  if (status === "pending") return "Review pending";
  if (status === "rejected") return "Evidence not accepted";
  return "External link — not verified";
}

export default function LearnerProfileLinksPanel({ initialLinks, publicProfilesEnabled }: Props) {
  const [links, setLinks] = useState(initialLinks);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Held in state, not left to the DOM: `form.reset()` cannot reach a
  // SheetSelect's own state, so the reset to the first kind is done here.
  const [kind, setKind] = useState<LearnerProfileLinkKind>("linkedin");

  async function request<T>(url: string, init?: RequestInit): Promise<T> {
    const response = await fetch(url, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
    const body = await response.json() as Envelope<T>;
    if (!response.ok || !body.ok) throw new Error(!body.ok ? body.error?.message || "Request failed." : "Request failed.");
    return body.data;
  }

  async function refresh() {
    const data = await request<{ links: LearnerProfileLink[] }>("/api/credentials/links");
    setLinks(data.links);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy("new"); setNotice(null); setError(null);
    const form = event.currentTarget; const data = new FormData(form);
    try {
      await request("/api/credentials/links", { method: "POST", body: JSON.stringify({
        kind: data.get("kind"), label: data.get("label"), url: data.get("url"),
        publicEnabled: data.get("publicEnabled") === "on",
      }) });
      form.reset(); setKind("linkedin"); await refresh();
      setNotice("Link saved. It remains labelled as external evidence until reviewed.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save the link."); }
    finally { setBusy(null); }
  }

  async function toggle(link: LearnerProfileLink) {
    setBusy(link.id); setNotice(null); setError(null);
    try {
      await request("/api/credentials/links", { method: "POST", body: JSON.stringify({
        id: link.id, kind: link.kind, label: link.label, url: link.url,
        publicEnabled: !link.publicEnabled,
      }) });
      await refresh(); setNotice(link.publicEnabled ? "Link made private." : "Link published on your credibility profile.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not change visibility."); }
    finally { setBusy(null); }
  }

  async function remove(link: LearnerProfileLink) {
    if (!window.confirm(`Delete “${link.label}”?`)) return;
    setBusy(link.id); setNotice(null); setError(null);
    try {
      await request(`/api/credentials/links/${link.id}`, { method: "DELETE" });
      await refresh(); setNotice("Link deleted.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not delete the link."); }
    finally { setBusy(null); }
  }

  /* 9 Oct colour pass: a brand panel, the add form and every saved link in
     white cards on it, outcomes on solid chips. Whole class strings only. */
  return <SectionPanel
    tone="brand"
    icon={Link2}
    title="Professional presence"
    description="LinkedIn, GitHub, Kaggle, badges, publications or a thesis. A link is evidence, not proof, and your contact details never appear on your public profile."
    actions={<span className="chip-brand shrink-0 px-3 py-1">Up to 20 links</span>}
  >
    {(notice || error) && <p role="status" className={`mb-4 ${error ? "notice-error" : "notice-success"}`}>{error || notice}</p>}
    <form onSubmit={save} className="card grid gap-4 p-5 md:grid-cols-2">
      <div><label className="label" htmlFor="profile-link-kind">Link type</label><SheetSelect id="profile-link-kind" name="kind" label="Link type" value={kind} onValueChange={(next) => setKind(next as LearnerProfileLinkKind)} groups={[{ options: KINDS.map(({ value, label }) => ({ value, label })) }]} /></div>
      <div><label className="label" htmlFor="profile-link-label">Display label</label><input id="profile-link-label" name="label" required minLength={2} maxLength={100} className="input" placeholder="My LinkedIn profile" /></div>
      <div className="md:col-span-2"><label className="label" htmlFor="profile-link-url">Public HTTPS URL</label><input id="profile-link-url" name="url" required type="url" inputMode="url" className="input" placeholder="https://www.linkedin.com/in/..." /></div>
      <label className={`flex items-start gap-3 rounded-xl border p-3 text-sm md:col-span-2 ${publicProfilesEnabled ? "border-input bg-card" : "border-border bg-muted text-muted-foreground"}`}><input type="checkbox" name="publicEnabled" className="mt-1" disabled={!publicProfilesEnabled} /><span><strong>Publish this link</strong><br />{publicProfilesEnabled ? "It appears only when your overall credibility profile is also public." : "Public profiles are not open yet."}</span></label>
      <button className="btn-primary md:w-fit" disabled={busy === "new"}>{busy === "new" ? "Saving…" : "Add link"}</button>
    </form>
    <div className="mt-5 grid gap-3 sm:grid-cols-2">
      {links.length === 0 ? <p className="card p-4 text-sm text-foreground sm:col-span-2">No links yet. Add one above, for example your LinkedIn, so a college or employer can see your work.</p> : links.map((link) => <article key={link.id} className="card p-4">
        <div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="text-xs font-semibold text-accent-foreground">{KINDS.find((item) => item.value === link.kind)?.label ?? link.kind.replaceAll("_", " ")}</p><h3 className="card-title mt-1">{link.label}</h3><a href={link.url} target="_blank" rel="noreferrer" className="mt-1 block break-all rounded text-sm font-semibold text-primary underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">{link.host}</a></div><span className={`shrink-0 ${link.verificationStatus === "verified" ? "chip-success" : link.verificationStatus === "rejected" ? "chip border-transparent bg-destructive text-destructive-foreground" : "chip"}`}>{trustLabel(link.verificationStatus)}</span></div>
        <div className="mt-4 flex flex-wrap gap-2"><button type="button" className="btn-ghost btn-sm" onClick={() => toggle(link)} disabled={busy === link.id}>{link.publicEnabled ? "Make private" : "Publish"}</button><button type="button" className="btn-danger btn-sm" onClick={() => remove(link)} disabled={busy === link.id}>Delete</button></div>
      </article>)}
    </div>
  </SectionPanel>;
}
